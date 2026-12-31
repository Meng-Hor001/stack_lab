use super::{run, Docker, Inventory};
use crate::adapters::docker_cli;
use crate::adapters::{
    execute,
    registry::{host_of, signed, Accounts},
};
use crate::domain::{resources::ResourceAction, valid_id, Result, CANCELLED};
use std::time::Duration;
use ResourceAction::*;

const CHANGED: &str = "The target changed. Refresh the inventory before trying again.";
const USED: &str = "A container still references this resource. Check stopped containers too.";
const UNVERIFIED: &str =
    "Could not verify the result. Refresh the original runtime before retrying.";

impl Inventory {
    fn member(&self, id: &str, name: &str, container: &str) -> Result<(&str, bool)> {
        let network = self
            .networks
            .iter()
            .find(|n| n.id == id && n.name == name)
            .ok_or(CHANGED)?;
        if network.builtin || network.scope != "local" || network.driver != "bridge" {
            return Err("Choose a user-defined local bridge network.".into());
        }
        let row = self
            .references
            .as_ref()
            .ok_or("Refresh to verify container membership.")?
            .iter()
            .find(|r| r.id == container && r.state == "running")
            .ok_or(CHANGED)?;
        let attached = match row.networks.get(name) {
            Some(e) if e.network_id == id => true,
            None if !row.networks.values().any(|e| e.network_id == id) => false,
            _ => return Err(CHANGED.into()),
        };
        Ok((&row.name, attached))
    }

    fn preview(&self, action: &ResourceAction) -> Result<String> {
        match action {
            TagImage { id, reference } => {
                let image = self.images.iter().find(|i| i.id == *id).ok_or(CHANGED)?;
                if self
                    .images
                    .iter()
                    .any(|i| i.tags.iter().flatten().any(|tag| tag == reference))
                {
                    return Err("That local tag is already in use. Choose another tag.".into());
                }
                let source = image
                    .tags
                    .iter()
                    .flatten()
                    .next()
                    .map_or("Untagged image", String::as_str);
                Ok(format!("Add local tag {reference} to {source} ({id})? Existing tags will stay in place."))
            }
            UntagImage { id, reference } => {
                let image = self.images.iter().find(|i| i.id == *id).ok_or(CHANGED)?;
                let others: Vec<_> = image
                    .tags
                    .iter()
                    .flatten()
                    .filter(|t| *t != "<none>:<none>" && *t != reference)
                    .map(String::as_str)
                    .collect();
                if !image.tags.iter().flatten().any(|tag| tag == reference) {
                    return Err(CHANGED.into());
                }
                if others.is_empty() {
                    return Err("This is the image's only tag. Delete the image instead.".into());
                }
                Ok(format!(
                    "Remove the tag {reference}? The image stays as {}.",
                    others.join(", ")
                ))
            }
            ClearBuildCache {} => Ok("Clear the build cache? Images, containers and volumes stay. The next build takes longer.".into()),
            ConnectNetwork {
                id,
                name,
                container,
            }
            | DisconnectNetwork {
                id,
                name,
                container,
            } => {
                let (service, attached) = self.member(id, name, container)?;
                if attached != matches!(action, DisconnectNetwork { .. }) {
                    return Err(CHANGED.into());
                }
                Ok(if attached {
                    format!("Disconnect {service} ({container}) from {name} ({id})? Active connections and service discovery on this network will be interrupted.")
                } else {
                    format!("Connect {service} ({container}) to {name} ({id})? Other containers on this network may reach its services.")
                })
            }
            _ => self.deletion(action),
        }
    }

    fn deletion(&self, action: &ResourceAction) -> Result<String> {
        let refs = self
            .references
            .as_ref()
            .ok_or("Cannot delete while container references are unknown.")?;
        match action {
            DeleteNetwork { id, name } => {
                let network = self
                    .networks
                    .iter()
                    .find(|n| n.id == *id && n.name == *name)
                    .ok_or(CHANGED)?;
                if network.builtin || network.scope != "local" {
                    return Err("Only user-defined local networks can be removed.".into());
                }
                if refs.iter().any(|r| {
                    r.networks.contains_key(name)
                        || r.networks.values().any(|e| e.network_id == *id)
                }) {
                    return Err(USED.into());
                }
                Ok(format!("Delete network {name} ({id})?"))
            }
            DeleteVolume { name, created } => {
                let volume = self
                    .volumes
                    .iter()
                    .find(|v| v.name == *name && v.created.as_ref() == Some(created))
                    .ok_or(CHANGED)?;
                if volume.scope != "local" || volume.driver != "local" {
                    return Err("Only local volumes can be deleted.".into());
                }
                if refs.iter().any(|r| {
                    r.mounts
                        .iter()
                        .any(|m| m.kind == "volume" && m.name.as_ref() == Some(name))
                }) {
                    return Err(USED.into());
                }
                Ok(format!("Permanently delete volume {name}? All data in this volume will be lost. This cannot be undone."))
            }
            DeleteImage { id, tag } => {
                let image = self.images.iter().find(|i| i.id == *id).ok_or(CHANGED)?;
                let tags: Vec<_> = image
                    .tags
                    .iter()
                    .flatten()
                    .filter(|t| *t != "<none>:<none>")
                    .collect();
                if tags.len() > 1 {
                    return Err("This image has more than one tag. Remove this tag instead.".into());
                }
                if tags.first().copied() != tag.as_ref() {
                    return Err(CHANGED.into());
                }
                let digest = |s: &str| s.trim_start_matches("sha256:").to_owned();
                if refs.iter().any(|r| digest(&r.image_id) == digest(id)) {
                    return Err(USED.into());
                }
                Ok(format!(
                    "Delete image {} ({id})?",
                    tag.as_deref().unwrap_or("without a tag")
                ))
            }
            _ => Err("Expected a deletion.".into()),
        }
    }
}

// Collect every approval before mutating this runtime. Keep native dialogs short
// enough to review even when the user selects an entire inventory.
fn confirm_deletions(
    location: &str,
    prompts: &[String],
    mut confirm: impl FnMut(String) -> bool,
) -> Result<()> {
    let mut start = 0;
    while start < prompts.len() {
        let mut end = start + 1;
        let mut size = prompts[start].len();
        while end < prompts.len() && end - start < 8 && size + prompts[end].len() <= 900 {
            size += prompts[end].len();
            end += 1;
        }
        let total = prompts.len();
        let heading = if end < total {
            format!(
                "Review {}–{end} of {total} on {location}. Continue to the next group?",
                start + 1
            )
        } else if start > 0 {
            format!(
                "Last group ({}–{end}). Delete all {total} reviewed items on {location}?",
                start + 1
            )
        } else {
            format!("Delete {total} selected on {location}?")
        };
        if !confirm(format!("{heading}\n\n{}", prompts[start..end].join("\n"))) {
            return Err(CANCELLED.into());
        }
        start = end;
    }
    Ok(())
}

impl Docker {
    pub fn delete_resources(
        &self,
        actions: &[ResourceAction],
        confirm: impl FnMut(String) -> bool,
    ) -> Result<()> {
        if actions.is_empty() {
            return Err("Select resources to delete.".into());
        }
        let before = self.inventory()?;
        let prompts = actions
            .iter()
            .map(|action| {
                action.validate()?;
                before.deletion(action)
            })
            .collect::<Result<Vec<_>>>()?;
        let location = format!(
            "{} · {}",
            crate::domain::engine::Identity::place(self),
            self.server
        );
        confirm_deletions(&location, &prompts, confirm)?;
        for (index, (action, prompt)) in actions.iter().zip(prompts).enumerate() {
            self.apply_confirmed(action, &prompt, None)
                .map_err(|error| {
                    format!("Verified {index} of {} deletions. {error}", actions.len())
                })?;
        }
        Ok(())
    }

    pub fn resource_action(
        &self,
        action: &ResourceAction,
        accounts: &Accounts,
        confirm: impl FnOnce(String) -> bool,
    ) -> Result<()> {
        action.validate()?;
        let before = self.inventory()?;
        let prompt = match action {
            PullImage { reference } => {
                let host = host_of(reference);
                let account = accounts
                    .user(&host)
                    .map(|user| format!(" Signs in to {host} as {user}."))
                    .unwrap_or_default();
                format!("Download {reference} from its registry? This can replace an existing local tag.{account}")
            }
            RunImage { id, name } => {
                let image = before.images.iter().find(|i| i.id == *id).ok_or(CHANGED)?;
                let tag = image
                    .tags
                    .as_ref()
                    .and_then(|tags| tags.first())
                    .map_or("untagged", String::as_str);
                format!("Run {name} using {tag} ({id}) with the image's default command? Only run trusted images.")
            }
            CreateNetwork { name, .. } if before.networks.iter().any(|n| n.name == *name) => {
                return Err("Network name already exists.".into())
            }
            CreateVolume { name } if before.volumes.iter().any(|v| v.name == *name) => {
                return Err("Volume name already exists.".into())
            }
            CreateNetwork { name, internal } => {
                let note = if *internal {
                    " Containers on it cannot reach the internet through this network."
                } else {
                    ""
                };
                format!("Create bridge network {name}?{note}")
            }
            CreateVolume { name } => format!("Create local volume {name}?"),
            _ => before.preview(action)?,
        };
        if !confirm(format!(
            "{prompt}\n\n{} · {}",
            crate::domain::engine::Identity::place(self),
            self.server
        )) {
            return Err(CANCELLED.into());
        }
        self.apply_confirmed(action, &prompt, Some(accounts))
    }

    fn apply_confirmed(
        &self,
        action: &ResourceAction,
        prompt: &str,
        accounts: Option<&Accounts>,
    ) -> Result<()> {
        self.verify()?;
        let args: Vec<&str> = match action {
            ClearBuildCache {} => {
                let mut command = docker_cli(&self.socket);
                command.args(["builder", "prune", "--all", "--force"]);
                execute(command, false, Duration::from_secs(600))?;
                return self.verify().map_err(|_| UNVERIFIED.into());
            }
            UntagImage { reference, .. } => vec!["image", "rm", "--no-prune", "--", reference],
            TagImage { id, reference } => vec!["image", "tag", "--", id, reference],
            ConnectNetwork { id, container, .. } => vec!["network", "connect", "--", id, container],
            DisconnectNetwork { id, container, .. } => {
                vec!["network", "disconnect", "--", id, container]
            }
            PullImage { reference } => vec!["image", "pull", "--quiet", "--", reference],
            CreateNetwork { name, internal } => {
                let mut args = vec!["network", "create", "--driver", "bridge"];
                if *internal {
                    args.push("--internal");
                }
                args.extend(["--", name]);
                args
            }
            CreateVolume { name } => vec!["volume", "create", "--driver", "local", "--", name],
            RunImage { id, name } => {
                // Use the immutable ID. Never resolve a mutable tag or implicitly pull.
                let created = run(
                    &self.socket,
                    &["create", "--pull=never", "--name", name, "--", id],
                )?;
                if !valid_id(&created) {
                    return Err(UNVERIFIED.into());
                }
                self.verify().map_err(|_| UNVERIFIED)?;
                run(&self.socket, &["start", "--", &created]).map_err(|_| {
                    "Container created. Start could not be verified. Check Containers and logs."
                })?;
                self.verify().map_err(|_| UNVERIFIED)?;
                let rows = self.inspect(&[&created]).map_err(|_| UNVERIFIED)?;
                if !rows
                    .iter()
                    .any(|r| r.id == created && r.name == *name && r.state == "running")
                {
                    return Err(
                        "Container created but not running. Check its logs in Containers.".into(),
                    );
                }
                return self.verify().map_err(|_| UNVERIFIED.into());
            }
            DeleteImage { id, .. } => vec!["image", "rm", "--no-prune", "--", id],
            DeleteNetwork { id, .. } => vec!["network", "rm", "--", id],
            DeleteVolume { name, .. } => vec!["volume", "rm", "--", name],
        };
        if matches!(
            action,
            ConnectNetwork { .. }
                | DisconnectNetwork { .. }
                | TagImage { .. }
                | UntagImage { .. }
                | DeleteImage { .. }
                | DeleteNetwork { .. }
                | DeleteVolume { .. }
        ) {
            // The user may have left the native confirmation open while Docker changed.
            if self.inventory()?.preview(action)? != prompt {
                return Err(CHANGED.into());
            }
            if let TagImage { reference, .. } = action {
                // Docker normalizes short repository names. Query the daemon for aliases too.
                if !run(
                    &self.socket,
                    &["image", "ls", "--quiet", "--no-trunc", "--", reference],
                )?
                .is_empty()
                {
                    return Err("Tag already exists. Choose another tag.".into());
                }
            }
        }
        self.verify()?;
        match (action, accounts) {
            (PullImage { reference }, Some(accounts)) => {
                let sign_in = accounts.sign_in(&[host_of(reference)])?;
                let mut command = signed(&self.socket, sign_in.as_ref())?;
                command.args(&args);
                execute(command, false, Duration::from_secs(1800))?;
            }
            _ => {
                run(&self.socket, &args)?;
            }
        }
        let after = self.inventory().map_err(|_| UNVERIFIED)?;
        let verified = match action {
            TagImage { id, reference } => run(
                &self.socket,
                &["image", "inspect", "--format", "{{.Id}}", "--", reference],
            )
            .is_ok_and(|actual| {
                actual.trim_start_matches("sha256:") == id.trim_start_matches("sha256:")
            }),
            ConnectNetwork {
                id,
                name,
                container,
            }
            | DisconnectNetwork {
                id,
                name,
                container,
            } => after
                .member(id, name, container)
                .is_ok_and(|(_, attached)| attached == matches!(action, ConnectNetwork { .. })),
            UntagImage { id, reference } => after
                .images
                .iter()
                .any(|i| i.id == *id && !i.tags.iter().flatten().any(|tag| tag == reference)),
            DeleteImage { id, .. } => !after.images.iter().any(|i| i.id == *id),
            DeleteNetwork { id, .. } => !after.networks.iter().any(|n| n.id == *id),
            DeleteVolume { name, .. } => !after.volumes.iter().any(|v| v.name == *name),
            CreateNetwork { name, internal } => after
                .networks
                .iter()
                .any(|n| n.name == *name && n.internal == *internal),
            CreateVolume { name } => after.volumes.iter().any(|v| v.name == *name),
            PullImage { reference } => run(
                &self.socket,
                &["image", "inspect", "--format", "{{.Id}}", "--", reference],
            )
            .is_ok_and(|id| after.images.iter().any(|i| i.id == id)),
            RunImage { .. } | ClearBuildCache {} => unreachable!(),
        };
        if !verified {
            #[cfg(test)]
            if let ConnectNetwork { container, .. } | DisconnectNetwork { container, .. } = action {
                eprintln!(
                    "Observed endpoint IDs: {:?}",
                    after
                        .references
                        .as_ref()
                        .and_then(|rows| rows.iter().find(|r| r.id == *container))
                        .map(|r| r
                            .networks
                            .iter()
                            .map(|(n, e)| (n, &e.network_id))
                            .collect::<Vec<_>>())
                );
            }
            return Err(UNVERIFIED.into());
        }
        self.verify().map_err(|_| UNVERIFIED.into())
    }
}

#[cfg(test)]
mod tests {
    use super::super::{Image, Network, Reference, Volume};
    use super::*;
    use crate::domain::engine::Engine;
    use serde_json::json;

    #[test]
    fn large_deletion_requires_every_confirmation() {
        let prompts = (0..18)
            .map(|i| format!("Delete volume vol-{i}?"))
            .collect::<Vec<_>>();
        let mut pages = Vec::new();
        let result = confirm_deletions("local", &prompts, |page| {
            pages.push(page);
            pages.len() < 3
        });
        assert_eq!(result.unwrap_err(), CANCELLED);
        assert!(pages[2].contains("Delete all 18"));
        for prompt in prompts {
            assert_eq!(pages.join("\n").matches(&prompt).count(), 1);
        }
    }

    pub(super) fn sample() -> Inventory {
        let image: Image = serde_json::from_value(json!({"id":"sha256:aaa","size":42,"tags":["example:v1"],"os":"linux","architecture":"amd64"})).unwrap();
        let network: Network = serde_json::from_value(
            json!({"id":"bbb","name":"qa","scope":"local","internal":false,"driver":"bridge"}),
        )
        .unwrap();
        let volume: Volume = serde_json::from_value(
            json!({"name":"data","scope":"local","driver":"local","created":"now"}),
        )
        .unwrap();
        let reference: Reference = serde_json::from_value(
            json!({"id":"container","name":"worker","state":"exited","image_id":"aaa",
            "networks":{"qa":{"NetworkID":"","IPAddress":"","GlobalIPv6Address":""}},
            "mounts":[{"Type":"volume","Name":"data","Destination":"/data","RW":true}]}),
        )
        .unwrap();
        Inventory {
            server: "demo".into(),
            images: vec![image],
            networks: vec![network],
            volumes: vec![volume],
            references: Some(vec![reference]),
        }
    }
    #[test]
    fn podman_resolves_only_unambiguous_network_names() {
        for (reported, expected) in [("", "bbb"), ("qa", "bbb"), ("other", "other")] {
            let mut inventory = sample();
            let rows = inventory.references.as_mut().unwrap();
            rows[0].networks.get_mut("qa").unwrap().network_id = reported.into();
            super::super::resolve_podman_endpoints(&inventory.networks, rows);
            assert_eq!(rows[0].networks["qa"].network_id, expected);
        }
        let mut inventory = sample();
        inventory.networks.extend(sample().networks);
        let rows = inventory.references.as_mut().unwrap();
        super::super::resolve_podman_endpoints(&inventory.networks, rows);
        assert!(rows[0].networks["qa"].network_id.is_empty());
    }

    #[test]
    fn refuses_deletion_for_stopped_or_unknown_references() {
        for action in [
            DeleteVolume {
                name: "data".into(),
                created: "now".into(),
            },
            DeleteNetwork {
                id: "bbb".into(),
                name: "qa".into(),
            },
            DeleteImage {
                id: "sha256:aaa".into(),
                tag: Some("example:v1".into()),
            },
        ] {
            let mut inventory = sample();
            assert_eq!(inventory.deletion(&action).unwrap_err(), USED);
            inventory.references = None;
            assert!(inventory.deletion(&action).is_err());
            inventory.references = Some(vec![]);
            assert!(inventory.deletion(&action).is_ok());
        }
    }
    #[test]
    fn blocks_replacements_system_networks_and_multiple_tags() {
        let mut inventory = sample();
        inventory.references = Some(vec![]);
        inventory.networks[0].builtin = true;
        inventory.images[0]
            .tags
            .as_mut()
            .unwrap()
            .push("example:v2".into());
        let untag = |reference: &str| UntagImage {
            id: "sha256:aaa".into(),
            reference: reference.into(),
        };
        let question = inventory.preview(&untag("example:v2")).unwrap();
        assert!(question.contains("stays as example:v1"), "{question}");
        assert!(inventory.preview(&untag("example:v3")).is_err());
        assert!(sample().preview(&untag("example:v1")).is_err());
        assert!(inventory
            .deletion(&DeleteNetwork {
                id: "bbb".into(),
                name: "qa".into()
            })
            .is_err());
        assert!(inventory
            .deletion(&DeleteImage {
                id: "sha256:aaa".into(),
                tag: Some("example:v1".into())
            })
            .is_err());
        assert!(inventory
            .deletion(&DeleteVolume {
                name: "data".into(),
                created: "before".into()
            })
            .is_err());
    }

    #[test]
    #[ignore = "requires the selected runtime, creates only temporary empty resources"]
    fn temporary_resources() -> Result<()> {
        let engine = match std::env::var("STACKLAB_TEST_ENGINE").as_deref() {
            Ok("podman") => Engine::Podman,
            Ok("native") => Engine::Native,
            Ok("local") => Engine::Local,
            _ => return Err("Select a test runtime.".into()),
        };
        let docker = Docker::connect(engine)?;
        let folder = tempfile::tempdir().unwrap();
        let accounts = crate::adapters::registry::tests::accounts(folder.path());
        let initial = docker.inventory()?;
        if initial.references.is_none() {
            return Err("Reference scan incomplete.".into());
        }
        let name = format!("sl-check-{}", uuid::Uuid::new_v4().simple());
        eprintln!("Temporary test name {name}");
        for create in [
            CreateVolume { name: name.clone() },
            CreateNetwork {
                name: name.clone(),
                internal: true,
            },
        ] {
            docker.resource_action(&create, &accounts, |_| true)?;
            let snapshot = docker.inventory()?;
            let delete = match create {
                CreateVolume { .. } => DeleteVolume {
                    name: name.clone(),
                    created: snapshot
                        .volumes
                        .iter()
                        .find(|v| v.name == name)
                        .and_then(|v| v.created.clone())
                        .ok_or("Missing creation time")?,
                },
                _ => DeleteNetwork {
                    name: name.clone(),
                    id: snapshot
                        .networks
                        .iter()
                        .find(|n| n.name == name)
                        .ok_or("Missing network")?
                        .id
                        .clone(),
                },
            };
            assert_eq!(
                docker
                    .resource_action(&delete, &accounts, |_| false)
                    .unwrap_err(),
                CANCELLED
            );
            docker.resource_action(&delete, &accounts, |_| true)?;
        }
        Ok(())
    }
}

#[test]
fn membership_and_tag_previews_require_current_resources() {
    let mut inventory = tests::sample();
    let attach = ConnectNetwork {
        id: "bbb".into(),
        name: "qa".into(),
        container: "container".into(),
    };
    let detach = DisconnectNetwork {
        id: "bbb".into(),
        name: "qa".into(),
        container: "container".into(),
    };
    assert!(inventory.preview(&detach).is_err());
    let row = &mut inventory.references.as_mut().unwrap()[0];
    row.state = "running".into();
    row.networks.get_mut("qa").unwrap().network_id = "bbb".into();
    assert!(inventory.preview(&attach).is_err());
    assert!(inventory.preview(&detach).unwrap().contains("worker"));
    inventory.references.as_mut().unwrap()[0].networks.clear();
    assert!(inventory.preview(&attach).is_ok());
    assert!(inventory.preview(&detach).is_err());
    inventory.networks[0].builtin = true;
    assert!(inventory.preview(&attach).is_err());
    assert!(inventory
        .preview(&TagImage {
            id: "sha256:aaa".into(),
            reference: "example:v1".into()
        })
        .is_err());
    assert!(inventory
        .preview(&TagImage {
            id: "sha256:aaa".into(),
            reference: "example:v2".into()
        })
        .is_ok());
}

#[test]
#[ignore = "uses a local alpine:3.21 image and temporary containers, tag and bridge"]
fn live_management() -> Result<()> {
    use crate::domain::{engine::Engine, CopySource, Draft};
    let engine = match std::env::var("STACKLAB_TEST_ENGINE").as_deref() {
        Ok("podman") => Engine::Podman,
        Ok("native") => Engine::Native,
        Ok("local") => Engine::Local,
        _ => return Err("Choose test engine.".into()),
    };
    let docker = Docker::connect(engine)?;
    let initial = docker.inventory()?;
    let image = initial
        .images
        .iter()
        .find(|i| {
            i.tags
                .iter()
                .flatten()
                .any(|t| t == "alpine:3.21" || t == "docker.io/library/alpine:3.21")
        })
        .ok_or("Pull alpine:3.21 first.")?;
    let folder = tempfile::tempdir().unwrap();
    let accounts = crate::adapters::registry::tests::accounts(folder.path());
    let name = format!("sl-{}", uuid::Uuid::new_v4().simple());
    let tag = format!("localhost/{name}:test");
    let socket = &docker.socket;
    let since = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap()
        .as_secs()
        - 1;
    let mut original = String::new();
    let mut copy = String::new();
    let mut network = String::new();
    let perform = |action| {
        eprintln!("Checking {action:?}");
        docker.resource_action(&action, &accounts, |_| true)
    };
    let result = (|| -> Result<()> {
        perform(TagImage {
            id: image.id.clone(),
            reference: tag.clone(),
        })?;
        original = run(
            socket,
            &[
                "run",
                "-d",
                "--pull=never",
                // A rootless slirp/pasta-only container cannot join another bridge.
                "--network",
                "bridge",
                "--label",
                &format!("stacklab.test={name}"),
                "--name",
                &name,
                &image.id,
                "sleep",
                "180",
            ],
        )?;
        if !valid_id(&original) {
            return Err("Invalid test ID.".into());
        }
        eprintln!("Checking duplicate");
        copy = docker.create(&Draft {
            copy_from: Some(CopySource {
                id: original.clone(),
                server: docker.server.clone(),
                generation: docker.connection.generation.clone(),
            }),
            name: format!("{name}-copy"),
            ..Default::default()
        })?;
        if docker.inspect(&[&copy])?[0].state != "created" {
            return Err("Duplicate must stay stopped.".into());
        }
        let before = docker.inspect(&[&original])?.remove(0);
        eprintln!("Checking restart and metrics");
        let before_metrics = serde_json::to_value(docker.sample(&original)?).unwrap();
        run(socket, &["restart", "--", &original])?;
        let after = docker.inspect(&[&original])?.remove(0);
        if before.started == after.started {
            return Err("Restart did not change start time.".into());
        }
        let after_metrics = serde_json::to_value(docker.sample(&original)?).unwrap();
        if before_metrics["started"] != before.started || after_metrics["started"] != after.started
        {
            return Err("Metrics did not follow restart.".into());
        }
        perform(CreateNetwork {
            name: name.clone(),
            internal: false,
        })?;
        network = docker
            .inventory()?
            .networks
            .into_iter()
            .find(|n| n.name == name)
            .ok_or(CHANGED)?
            .id;
        perform(ConnectNetwork {
            id: network.clone(),
            name: name.clone(),
            container: original.clone(),
        })?;
        perform(DisconnectNetwork {
            id: network.clone(),
            name: name.clone(),
            container: original.clone(),
        })?;
        eprintln!("Checking events");
        if !docker.inventory_events(since)?.1 {
            return Err("Event missing.".into());
        }
        Ok(())
    })();
    docker.verify()?;
    for id in [&original, &copy].into_iter().filter(|s| valid_id(s)) {
        if id == &original {
            run(socket, &["stop", "--", id])?;
        }
        run(socket, &["rm", "--", id])?;
    }
    if valid_id(&network) {
        perform(DeleteNetwork {
            id: network,
            name: name.clone(),
        })?;
    }
    if let Ok(current) = run(
        socket,
        &["image", "inspect", "--format", "{{.Id}}", "--", &tag],
    ) {
        if current == image.id {
            run(socket, &["image", "rm", "--no-prune", "--", &tag])?;
        }
    }
    let after = docker.inventory()?;
    let ids = |inv: &Inventory| {
        inv.references
            .as_ref()
            .map(|refs| refs.iter().map(|r| r.id.clone()).collect::<Vec<_>>())
    };
    let image_state = |inv: &Inventory| {
        let mut rows = inv
            .images
            .iter()
            .map(|i| (i.id.clone(), i.tags.clone().unwrap_or_default()))
            .collect::<Vec<_>>();
        rows.sort();
        rows
    };
    let network_ids = |inv: &Inventory| {
        let mut rows = inv
            .networks
            .iter()
            .map(|n| (n.id.clone(), n.name.clone()))
            .collect::<Vec<_>>();
        rows.sort();
        rows
    };
    let volumes = |inv: &Inventory| {
        let mut rows = inv
            .volumes
            .iter()
            .map(|v| v.name.clone())
            .collect::<Vec<_>>();
        rows.sort();
        rows
    };
    if ids(&initial) != ids(&after)
        || image_state(&initial) != image_state(&after)
        || network_ids(&initial) != network_ids(&after)
        || volumes(&initial) != volumes(&after)
        || after.networks.iter().any(|n| n.name == name)
        || after
            .images
            .iter()
            .any(|i| i.tags.iter().flatten().any(|t| t == &tag))
    {
        return Err("Test cleanup incomplete.".into());
    }
    result
}
