//! Read-only disk usage. Nothing here can remove data.
use super::{api, Docker};
use crate::domain::Result;
use serde::Serialize;
use serde_json::Value;
use std::collections::BTreeMap;

/// The engine measures every volume, which takes a while with large ones.
const SECONDS: u32 = 60;

#[derive(Serialize, Debug, PartialEq)]
pub struct Cache {
    total: u64,
    reclaimable: u64,
}

/// Bytes by identity. A missing entry means that the engine did not measure it.
#[derive(Serialize, Debug, PartialEq)]
pub struct Usage {
    server: String,
    /// All image layers, counting shared ones once.
    layers: Option<u64>,
    /// What each image uses alone, without layers that other images share.
    images: BTreeMap<String, u64>,
    /// The files each container wrote, without its image.
    containers: BTreeMap<String, u64>,
    volumes: BTreeMap<String, u64>,
    cache: Option<Cache>,
}

fn sizes(
    items: Option<&Vec<Value>>,
    id: &str,
    size: impl Fn(&Value) -> Option<u64>,
) -> BTreeMap<String, u64> {
    items
        .into_iter()
        .flatten()
        .filter_map(|item| Some((item[id].as_str()?.to_owned(), size(item)?)))
        .collect()
}

/// Reads both layouts. Engine API 1.52 and Podman group each kind under "...Usage".
fn parse(server: String, raw: &str) -> Result<Usage> {
    let data: Value = serde_json::from_str(raw).map_err(|_| "Invalid disk usage response.")?;
    if !data.is_object() {
        return Err("Invalid disk usage response.".into());
    }
    let items = |group: &str, old: &str| {
        data[group]["Items"]
            .as_array()
            .or_else(|| data[old].as_array())
    };
    let cache = data["BuildCacheUsage"]["TotalSize"]
        .as_u64()
        .map(|total| Cache {
            total,
            reclaimable: data["BuildCacheUsage"]["Reclaimable"].as_u64().unwrap_or(0),
        })
        .or_else(|| {
            let records = data["BuildCache"].as_array()?;
            // Shared records are also counted in an image.
            let sum = |idle: bool| {
                records
                    .iter()
                    .filter(|r| r["Shared"] != true && !(idle && r["InUse"] == true))
                    .filter_map(|r| r["Size"].as_u64())
                    .sum()
            };
            Some(Cache {
                total: sum(false),
                reclaimable: sum(true),
            })
        });
    Ok(Usage {
        server,
        layers: data["ImageUsage"]["TotalSize"]
            .as_u64()
            .or_else(|| data["LayersSize"].as_u64()),
        // -1 means unknown and is not a u64, so those entries are left out.
        images: sizes(items("ImageUsage", "Images"), "Id", |i| {
            i["Size"].as_u64()?.checked_sub(i["SharedSize"].as_u64()?)
        }),
        // Docker leaves out SizeRw when a container wrote nothing.
        containers: sizes(items("ContainerUsage", "Containers"), "Id", |c| {
            if c["SizeRw"].is_null() {
                Some(0)
            } else {
                c["SizeRw"].as_u64()
            }
        }),
        volumes: sizes(items("VolumeUsage", "Volumes"), "Name", |v| {
            v["UsageData"]["Size"].as_u64()
        }),
        cache,
    })
}

impl Docker {
    pub fn disk_usage(&self) -> Result<Usage> {
        let raw = api::get_within(&self.socket, "/system/df?verbose=true", SECONDS)?;
        self.verify()?;
        parse(self.server.clone(), &raw)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn both_engine_layouts_give_the_same_sizes() {
        let images = json!([{"Id":"sha256:a","Size":100,"SharedSize":30},{"Id":"sha256:b","Size":50,"SharedSize":-1}]);
        let containers = json!([{"Id":"c","SizeRw":7,"Labels":{"key":"private"}},{"Id":"d"}]);
        let volumes = json!([{"Name":"data","Mountpoint":"/private","UsageData":{"Size":12,"RefCount":0}},
            {"Name":"remote","UsageData":{"Size":-1,"RefCount":-1}},{"Name":"unmeasured"}]);
        let old = json!({"LayersSize":120,"Images":images,"Containers":containers,"Volumes":volumes,
            "BuildCache":[{"Size":5,"InUse":true,"Shared":false},{"Size":4,"InUse":false,"Shared":false},
                {"Size":90,"InUse":false,"Shared":true}]});
        let new = json!({"ImageUsage":{"TotalSize":120,"Items":images},"ContainerUsage":{"Items":containers},
            "VolumeUsage":{"Items":volumes},"BuildCacheUsage":{"TotalSize":9,"Reclaimable":4}});
        let usage = parse("s".into(), &old.to_string()).unwrap();
        assert_eq!(usage, parse("s".into(), &new.to_string()).unwrap());
        assert_eq!(usage.layers, Some(120));
        assert_eq!(usage.images, BTreeMap::from([("sha256:a".into(), 70)]));
        assert_eq!(
            usage.containers,
            BTreeMap::from([("c".into(), 7), ("d".into(), 0)])
        );
        assert_eq!(usage.volumes, BTreeMap::from([("data".into(), 12)]));
        assert_eq!(
            usage.cache,
            Some(Cache {
                total: 9,
                reclaimable: 4
            })
        );
        assert!(!serde_json::to_string(&usage).unwrap().contains("private"));
    }

    /// Only reads.
    #[test]
    #[ignore = "requires a running local Docker"]
    fn live_disk_usage() -> Result<()> {
        let docker = Docker::connect(crate::domain::engine::Engine::Local)?;
        let usage = docker.disk_usage()?;
        assert!(usage.layers.is_some());
        Ok(())
    }

    #[test]
    fn empty_groups_are_unknown_instead_of_zero() {
        // Podman's answer without any data.
        let raw = r#"{"ImageUsage":{},"ContainerUsage":{},"VolumeUsage":{},"BuildCacheUsage":{}}"#;
        let usage = parse("s".into(), raw).unwrap();
        assert!(usage.layers.is_none() && usage.cache.is_none() && usage.volumes.is_empty());
        assert!(parse("s".into(), "[]").is_err());
        assert!(parse("s".into(), "unavailable").is_err());
    }
}
