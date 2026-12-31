mod actions;
use super::{run, Docker};
use crate::domain::{valid_id, Result};
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

#[derive(Serialize)]
pub struct Inventory {
    server: String,
    images: Vec<Image>,
    networks: Vec<Network>,
    volumes: Vec<Volume>,
    // None means unknown across all three inventories, including stopped services.
    references: Option<Vec<Reference>>,
}

#[derive(Deserialize, Serialize)]
struct Image {
    id: String,
    tags: Option<Vec<String>>,
    size: u64,
    os: String,
    architecture: String,
}

#[derive(Deserialize, Serialize)]
struct Network {
    id: String,
    name: String,
    driver: String,
    scope: String,
    internal: bool,
    pools: Option<Vec<Pool>>,
    #[serde(skip_deserializing)]
    builtin: bool,
}
#[derive(Deserialize, Serialize)]
struct Pool {
    #[serde(rename(deserialize = "Subnet"))]
    subnet: Option<String>,
    #[serde(rename(deserialize = "Gateway"))]
    gateway: Option<String>,
    #[serde(rename(deserialize = "IPRange"))]
    range: Option<String>,
}

#[derive(Deserialize, Serialize)]
struct Volume {
    name: String,
    driver: String,
    scope: String,
    anonymous: Option<bool>,
    #[serde(default)]
    driver_options: bool,
    usage_bytes: Option<u64>,
    created: Option<String>,
}

#[derive(Deserialize, Serialize)]
struct Reference {
    id: String,
    name: String,
    state: String,
    image_id: String,
    networks: BTreeMap<String, Endpoint>,
    mounts: Vec<Mount>,
}
#[derive(Deserialize, Serialize)]
struct Endpoint {
    #[serde(rename(deserialize = "NetworkID"))]
    network_id: String,
    #[serde(rename(deserialize = "Aliases"))]
    aliases: Option<Vec<String>>,
    #[serde(rename(deserialize = "IPAddress"))]
    ipv4: String,
    #[serde(rename(deserialize = "GlobalIPv6Address"))]
    ipv6: String,
}
#[derive(Deserialize, Serialize)]
struct Mount {
    #[serde(rename(deserialize = "Type"))]
    kind: String,
    #[serde(rename(deserialize = "Name"))]
    name: Option<String>,
    #[serde(rename(deserialize = "Destination"))]
    destination: String,
    #[serde(rename(deserialize = "RW"))]
    writable: bool,
}

const IMAGE: &str = r#"{"id":{{json .Id}},"tags":{{json .RepoTags}},"size":{{.Size}},"os":{{json .Os}},"architecture":{{json .Architecture}}}"#;
const NETWORK: &str = r#"{"id":{{json .Id}},"name":{{json .Name}},"driver":{{json .Driver}},"scope":{{json .Scope}},"internal":{{.Internal}},"pools":{{json .IPAM.Config}}}"#;
const VOLUME: &str = r#"{"driver_options":{{if .Options}}true{{else}}false{{end}},"created":{{json .CreatedAt}},"name":{{json .Name}},"driver":{{json .Driver}},"scope":{{json .Scope}},"anonymous":{{$anon := false}}{{range $k, $v := .Labels}}{{if eq $k "com.docker.volume.anonymous"}}{{$anon = true}}{{end}}{{end}}{{if $anon}}true{{else}}null{{end}}}"#;
const REF: &str = r#"{"id":{{json .Id}},"name":{{json .Name}},"state":{{json .State.Status}},"image_id":{{json .Image}},"networks":{{json .NetworkSettings.Networks}},"mounts":{{json .Mounts}}}"#;

fn inspect<T: serde::de::DeserializeOwned>(
    socket: &str,
    kind: &str,
    format: &str,
    ids: &[&str],
    key: impl Fn(&T) -> &str,
) -> Result<Vec<T>> {
    let mut rows = Vec::new();
    for batch in ids.chunks(64) {
        let mut args = vec![kind, "inspect", "--format", format, "--"];
        args.extend_from_slice(batch);
        let data = run(socket, &args)?;
        rows.extend(parse_batch(&data, batch, &key)?);
    }
    Ok(rows)
}

fn parse_batch<T: serde::de::DeserializeOwned>(
    data: &str,
    batch: &[&str],
    key: impl Fn(&T) -> &str,
) -> Result<Vec<T>> {
    let mut rows = Vec::new();
    let mut lines = data.lines();
    for id in batch {
        let row: T = serde_json::from_str(lines.next().ok_or("Incomplete inventory.")?)
            .map_err(|_| "Invalid resource inspection.")?;
        if key(&row) != *id {
            return Err("Resource changed. Refresh inventory.".into());
        }
        rows.push(row);
    }
    if lines.next().is_some() {
        return Err("Unexpected inventory rows.".into());
    }
    Ok(rows)
}

fn keys(raw: &str) -> Vec<&str> {
    let mut ids: Vec<_> = raw.lines().collect();
    ids.sort_unstable();
    ids.dedup();
    ids
}

// Podman may put a network name (or an empty value) in NetworkID.
// Resolve only an exact, unique name from this socket's inspected network list.
fn resolve_podman_endpoints(networks: &[Network], rows: &mut [Reference]) {
    for row in rows {
        for (name, endpoint) in &mut row.networks {
            if !endpoint.network_id.is_empty() && endpoint.network_id != *name {
                continue;
            }
            let mut matching = networks.iter().filter(|n| n.name == *name);
            if let (Some(network), None) = (matching.next(), matching.next()) {
                endpoint.network_id.clone_from(&network.id);
            }
        }
    }
}

impl Docker {
    /// ID, name and state of every container that keeps this volume busy.
    pub(super) fn volume_users(&self, name: &str) -> Result<Vec<(String, String, String)>> {
        Ok(self
            .references()?
            .into_iter()
            .filter(|row| {
                row.mounts
                    .iter()
                    .any(|m| m.kind == "volume" && m.name.as_deref() == Some(name))
                    && !matches!(row.state.as_str(), "created" | "exited")
            })
            .map(|row| (row.id, row.name, row.state))
            .collect())
    }
    pub(super) fn check_volume_idle(&self, name: &str) -> Result<()> {
        let refs = self
            .references()
            .map_err(|_| "Cannot verify attachments. Refresh inventory.")?;
        for row in refs {
            if row
                .mounts
                .iter()
                .any(|m| m.kind == "volume" && m.name.as_deref() == Some(name))
                && !matches!(row.state.as_str(), "created" | "exited")
            {
                return Err("Stop all attached containers before copying this volume.".into());
            }
        }
        Ok(())
    }
    fn references(&self) -> Result<Vec<Reference>> {
        let list = || run(&self.socket, &["ps", "-aq", "--no-trunc"]);
        let before = list()?;
        let ids = keys(&before);
        if !ids.iter().all(|id| valid_id(id)) {
            return Err("Invalid container identity.".into());
        }
        let mut refs = inspect(&self.socket, "container", REF, &ids, |r: &Reference| &r.id)?;
        if keys(&list()?) != ids {
            return Err("Container list changed.".into());
        }
        for r in &mut refs {
            r.name = r.name.trim_start_matches('/').to_owned();
            if r.mounts
                .iter()
                .any(|m| m.kind == "volume" && m.name.as_deref().unwrap_or("").is_empty())
            {
                return Err("Missing volume identity.".into());
            }
        }
        Ok(refs)
    }

    pub fn inventory(&self) -> Result<Inventory> {
        let list = |kind| run(&self.socket, &[kind, "ls", "-q", "--no-trunc"]);
        let images = inspect(
            &self.socket,
            "image",
            IMAGE,
            &keys(&list("image")?),
            |r: &Image| &r.id,
        )?;
        let mut networks = inspect(
            &self.socket,
            "network",
            NETWORK,
            &keys(&list("network")?),
            |r: &Network| &r.id,
        )?;
        for n in &mut networks {
            n.builtin = crate::domain::resources::protected_network(&n.name);
        }
        let names = run(&self.socket, &["volume", "ls", "-q"])?;
        let volumes = inspect(
            &self.socket,
            "volume",
            VOLUME,
            &keys(&names),
            |r: &Volume| &r.name,
        )?;
        let mut references = self.references().ok();
        if self.engine.is_podman() {
            if let Some(rows) = &mut references {
                resolve_podman_endpoints(&networks, rows);
            }
        }
        self.verify()?;
        Ok(Inventory {
            server: self.server.clone(),
            images,
            networks,
            volumes,
            references,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn untagged_image_and_multiple_tags() {
        let raw = r#"{"id":"a","tags":null,"size":42,"os":"linux","architecture":"amd64"}
{"id":"b","tags":["db:1","db:latest"],"size":100,"os":"linux","architecture":"arm64"}"#;
        let rows = parse_batch(raw, &keys("b\na\nb"), |i: &Image| &i.id).unwrap();
        assert!(rows[0].tags.is_none());
        assert_eq!(rows[1].tags.as_ref().unwrap().len(), 2);
    }

    #[test]
    fn incomplete_or_changed_scan_cannot_report_empty_usage() {
        let row = r#"{"name":"data","driver":"local","scope":"local","anonymous":null}"#;
        fn name(v: &Volume) -> &str {
            &v.name
        }
        assert!(parse_batch(row, &["data", "other"], name).is_err());
        assert!(parse_batch(row, &["replacement"], name).is_err());
        assert!(parse_batch(row, &[], name).is_err());
    }

    #[test]
    fn stopped_service_keeps_mounts_and_aliases_without_host_details() {
        let row: Reference = serde_json::from_value(json!({
            "id":"c","name":"/db","state":"exited","image_id":"i",
            "networks":{"qa":{"NetworkID":"n","Aliases":["db"],"IPAddress":"","GlobalIPv6Address":"","DriverOpts":{"key":"private"}}},
            "mounts":[{"Type":"volume","Name":"data","Destination":"/db","RW":false},
            {"Type":"bind","Source":"/private","Destination":"/config","RW":true}]
        })).unwrap();
        assert_eq!(row.networks["qa"].aliases.as_ref().unwrap(), &["db"]);
        assert_eq!(row.mounts[0].name.as_deref(), Some("data"));
        assert!(!row.mounts[0].writable);
        assert_eq!(row.mounts[1].kind, "bind");
        assert!(!serde_json::to_string(&row).unwrap().contains("private"));
    }
}
