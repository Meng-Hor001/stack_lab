use super::{run, Docker, Inventory};
use crate::domain::{resources::ResourceAction, valid_id, Result, CANCELLED};
use ResourceAction::*;

const CHANGED: &str = "The target changed. Refresh the inventory before trying again.";
const USED: &str = "A container still references this resource. Check stopped containers too.";
const UNVERIFIED: &str =
    "Could not verify the result. Refresh the original runtime before retrying.";

impl Inventory {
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
                    return Err(
                        "This image has multiple tags. Remove extra tags with Docker first.".into(),
                    );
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

impl Docker {
    pub fn resource_action(
        &self,
        action: &ResourceAction,
        confirm: impl FnOnce(String) -> bool,
    ) -> Result<()> {
        action.validate()?;
        let before = self.inventory()?;
        let prompt = match action {
            PullImage { reference } => format!(
                "Pull {reference} from its registry? This can replace an existing local tag."
            ),
            RunImage { id, name } => {
                let image = before.images.iter().find(|i| i.id == *id).ok_or(CHANGED)?;
                let tag = image
                    .tags
                    .as_ref()
                    .and_then(|tags| tags.first())
                    .map_or("untagged", String::as_str);
                format!("Run {name} using {tag} ({id}) with the image's default command? Only run trusted images.")
            }
            CreateNetwork { name } if before.networks.iter().any(|n| n.name == *name) => {
                return Err("Network name already exists.".into())
            }
            CreateVolume { name } if before.volumes.iter().any(|v| v.name == *name) => {
                return Err("Volume name already exists.".into())
            }
            CreateNetwork { name } => format!("Create bridge network {name}?"),
            CreateVolume { name } => format!("Create local volume {name}?"),
            _ => before.deletion(action)?,
        };
        if !confirm(format!(
            "{prompt}\n\n{} · {}",
            self.engine.label(),
            self.server
        )) {
            return Err(CANCELLED.into());
        }
        self.verify()?;
        let args: Vec<&str> = match action {
            PullImage { reference } => vec!["image", "pull", "--quiet", "--", reference],
            CreateNetwork { name } => vec!["network", "create", "--driver", "bridge", "--", name],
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
            DeleteImage { .. } | DeleteNetwork { .. } | DeleteVolume { .. }
        ) {
            // The user may have left the native confirmation open while Docker changed.
            self.inventory()?.deletion(action)?;
        }
        self.verify()?;
        run(&self.socket, &args)?;
        let after = self.inventory().map_err(|_| UNVERIFIED)?;
        let verified = match action {
            DeleteImage { id, .. } => !after.images.iter().any(|i| i.id == *id),
            DeleteNetwork { id, .. } => !after.networks.iter().any(|n| n.id == *id),
            DeleteVolume { name, .. } => !after.volumes.iter().any(|v| v.name == *name),
            CreateNetwork { name } => after.networks.iter().any(|n| n.name == *name),
            CreateVolume { name } => after.volumes.iter().any(|v| v.name == *name),
            PullImage { reference } => run(
                &self.socket,
                &["image", "inspect", "--format", "{{.Id}}", "--", reference],
            )
            .is_ok_and(|id| after.images.iter().any(|i| i.id == id)),
            RunImage { .. } => unreachable!(),
        };
        if !verified {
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

    fn sample() -> Inventory {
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
            Ok("native") => Engine::Native,
            Ok("local") => Engine::Local,
            _ => return Err("Select a test runtime.".into()),
        };
        let docker = Docker::connect(engine)?;
        let initial = docker.inventory()?;
        if initial.references.is_none() {
            return Err("Reference scan incomplete.".into());
        }
        let name = format!("sl-check-{}", uuid::Uuid::new_v4().simple());
        eprintln!("Temporary test name {name}");
        for create in [
            CreateVolume { name: name.clone() },
            CreateNetwork { name: name.clone() },
        ] {
            docker.resource_action(&create, |_| true)?;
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
                docker.resource_action(&delete, |_| false).unwrap_err(),
                CANCELLED
            );
            docker.resource_action(&delete, |_| true)?;
        }
        Ok(())
    }
}
