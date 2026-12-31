use super::{valid_id, Result};

#[derive(serde::Deserialize, Debug)]
#[serde(tag = "kind", rename_all = "snake_case", deny_unknown_fields)]
pub enum ResourceAction {
    TagImage {
        id: String,
        reference: String,
    },
    /// Removes one of several tags. The image stays.
    UntagImage {
        id: String,
        reference: String,
    },
    ClearBuildCache {},
    ConnectNetwork {
        id: String,
        name: String,
        container: String,
    },
    DisconnectNetwork {
        id: String,
        name: String,
        container: String,
    },
    PullImage {
        reference: String,
    },
    CreateNetwork {
        name: String,
        /// Containers reach each other, but nothing outside the network.
        #[serde(default)]
        internal: bool,
    },
    CreateVolume {
        name: String,
    },
    DeleteNetwork {
        id: String,
        name: String,
    },
    DeleteVolume {
        name: String,
        created: String,
    },
    DeleteImage {
        id: String,
        tag: Option<String>,
    },
    RunImage {
        id: String,
        name: String,
    },
}

impl ResourceAction {
    pub fn title(&self) -> &'static str {
        match self {
            Self::TagImage { .. } => "Tag image",
            Self::UntagImage { .. } => "Remove tag",
            Self::ClearBuildCache {} => "Clear build cache",
            Self::ConnectNetwork { .. } => "Connect network",
            Self::DisconnectNetwork { .. } => "Disconnect network",
            Self::PullImage { .. } => "Pull image",
            Self::CreateNetwork { .. } => "Create network",
            Self::CreateVolume { .. } => "Create volume",
            Self::DeleteNetwork { .. } => "Delete network",
            Self::DeleteVolume { .. } => "Delete volume",
            Self::DeleteImage { .. } => "Delete image",
            Self::RunImage { .. } => "Run image",
        }
    }
}

fn name_ok(name: &str) -> bool {
    (2..=128).contains(&name.len())
        && name.as_bytes()[0].is_ascii_alphanumeric()
        && name
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"_.-".contains(&b))
}

pub fn protected_network(name: &str) -> bool {
    matches!(
        name,
        "bridge" | "host" | "none" | "podman" | "ingress" | "docker_gwbridge"
    )
}

fn image_id(id: &str) -> bool {
    valid_id(id.strip_prefix("sha256:").unwrap_or(id))
}

pub fn reference_ok(s: &str) -> bool {
    (1..=512).contains(&s.len())
        && s.as_bytes()[0].is_ascii_alphanumeric()
        && s.bytes()
            .all(|c| c.is_ascii_alphanumeric() || b"._:/-".contains(&c))
        && s.split('/').all(|part| !matches!(part, "" | "." | ".."))
        && !s.ends_with(':')
}

/// A repository with an explicit tag.
pub fn tag_ok(reference: &str) -> bool {
    reference_ok(reference)
        && reference
            .rsplit('/')
            .next()
            .and_then(|n| n.split_once(':'))
            .is_some_and(|(repo, tag)| !repo.is_empty() && tag.len() <= 128 && !tag.contains(':'))
}

impl ResourceAction {
    pub fn validate(&self) -> Result<()> {
        use ResourceAction::*;
        let valid = match self {
            TagImage { id, reference } => image_id(id) && tag_ok(reference),
            UntagImage { id, reference } => image_id(id) && reference_ok(reference),
            ClearBuildCache {} => true,
            ConnectNetwork {
                id,
                name,
                container,
            }
            | DisconnectNetwork {
                id,
                name,
                container,
            } => valid_id(id) && name_ok(name) && !protected_network(name) && valid_id(container),
            PullImage { reference } => reference_ok(reference),
            CreateVolume { name } => name_ok(name),
            CreateNetwork { name, .. } => name_ok(name) && !protected_network(name),
            RunImage { id, name } => image_id(id) && name_ok(name),
            DeleteImage { id, tag } => image_id(id) && tag.as_deref().is_none_or(reference_ok),
            DeleteVolume { name, created } => {
                name_ok(name)
                    && !created.is_empty()
                    && created.len() <= 128
                    && !created.chars().any(char::is_control)
            }
            DeleteNetwork { id, name } => valid_id(id) && name_ok(name) && !protected_network(name),
        };
        if valid {
            Ok(())
        } else {
            Err("Invalid resource name, reference or identity. Check the selected runtime.".into())
        }
    }
}

#[test]
fn resource_arguments_are_data() {
    for name in ["--force", "../dir", "a\nb", "a b", "a;b", "/tmp/path", ""] {
        assert!(!name_ok(name));
        assert!(!reference_ok(name));
    }
    assert!(reference_ok("registry.example:5000/team/worker:1.2.3"));
    assert!(!reference_ok("https://example.org/image"));
    assert!(ResourceAction::CreateNetwork {
        name: "bridge".into(),
        internal: false,
    }
    .validate()
    .is_err());
    assert!(!image_id("sha256:abc"));
}
