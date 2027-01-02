// Keep file authority in the native process. Only the last picker selection is usable.
use super::{compose, review, Docker, Path, Result, Value, CANCELLED};
use crate::domain::Container;
use serde_json::json;
use sha2::{Digest, Sha256};
use std::{
    collections::HashSet,
    fs,
    io::{Read, Write},
    path::PathBuf,
    sync::Mutex,
};

const STALE: &str = "The project or runtime changed. Open the file again before continuing.";
const LIMIT: usize = 1024 * 1024;
const INVALID:&str="Cannot resolve Compose YAML. Check the Compose plugin, syntax, service references and .env values.";
const WRITE: &str = "Could not save the project. Check write access and available space.";

#[derive(Clone)]
pub struct Selection {
    token: String,
    path: PathBuf,
    server: String,
    generation: String,
    revision: [u8; 32],
    model: Option<[u8; 32]>,
}
#[derive(Default)]
pub struct Projects(pub Mutex<Option<Selection>>);

#[derive(serde::Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Request {
    pub operation: String,
    token: Option<String>,
    yaml: Option<String>,
    #[serde(default)]
    profiles: Vec<String>,
}
impl Request {
    pub fn valid(&self) -> bool {
        if self.profiles.len() > 64
            || self.profiles.iter().any(|p| !super::safe(p))
            || (self.operation == "open" && !self.profiles.is_empty())
        {
            return false;
        }
        let token = self
            .token
            .as_ref()
            .is_some_and(|s| s.len() == 36 && uuid::Uuid::parse_str(s).is_ok());
        match self.operation.as_str() {
            "open" => self.token.is_none() && self.yaml.is_none(),
            "validate" | "save" => {
                token
                    && self
                        .yaml
                        .as_ref()
                        .is_some_and(|s| !s.is_empty() && s.len() <= LIMIT && !s.contains('\0'))
            }
            "build" | "edit" | "refresh" | "up" | "stop" | "restart" | "down" => {
                token && self.yaml.is_none()
            }
            _ => false,
        }
    }
}
pub(super) fn read(file: &Path) -> Result<String> {
    if !fs::symlink_metadata(file).is_ok_and(|m| m.is_file() && m.len() <= LIMIT as u64) {
        return Err("Choose a regular Compose file up to 1 MiB.".into());
    }
    let mut yaml = String::new();
    fs::File::open(file)
        .map_err(|_| STALE)?
        .take((LIMIT + 1) as u64)
        .read_to_string(&mut yaml)
        .map_err(|_| "Expected UTF-8 Compose YAML.")?;
    if yaml.len() > LIMIT {
        return Err(STALE.into());
    }
    Ok(yaml)
}
pub(super) fn resolve(
    socket: &str,
    file: &Path,
    yaml: String,
    profiles: &[String],
) -> Result<Value> {
    let mut args = Vec::new();
    for profile in profiles {
        args.extend(["--profile", profile.as_str()]);
    }
    args.extend(["config", "--format", "json"]);
    let json = compose(socket, file.parent().ok_or(STALE)?, &args, yaml).map_err(|_| INVALID)?;
    serde_json::from_str(&json).map_err(|_| INVALID.into())
}
fn digest(s: &str) -> [u8; 32] {
    Sha256::digest(s.as_bytes()).into()
}

fn replace(path: &Path, revision: [u8; 32], yaml: &str) -> Result<()> {
    let permissions = fs::metadata(path).map_err(|_| STALE)?.permissions();
    if permissions.readonly() {
        return Err(WRITE.into());
    }
    let mut tmp =
        tempfile::NamedTempFile::new_in(path.parent().ok_or(WRITE)?).map_err(|_| WRITE)?;
    tmp.write_all(yaml.as_bytes())
        .and_then(|_| tmp.as_file().set_permissions(permissions))
        .and_then(|_| tmp.as_file().sync_all())
        .map_err(|_| WRITE)?;
    if digest(&read(path)?) != revision {
        return Err(STALE.into());
    }
    tmp.persist(path).map_err(|_| WRITE)?;
    Ok(())
}

pub(super) fn shared(project: &str, folder: &str) -> String {
    format!("Another project in {folder} is also named {project}, so this file would change its containers. Choose Edit YAML and add a different name as the first line, for example \"name: {project}-2\".")
}
/// Docker allows each container name once.
pub(super) fn check_names(model: &Value, rows: &[Container]) -> Result<()> {
    for (service, spec) in model["services"].as_object().ok_or(INVALID)? {
        let Some(name) = spec["container_name"].as_str() else {
            continue;
        };
        if rows.iter().any(|row| {
            row.name == name
                && !(row.compose_project.as_deref() == model["name"].as_str()
                    && row.compose_service.as_ref() == Some(service))
        }) {
            return Err(format!("A container named {name} already exists. Choose Edit YAML and change container_name of {service}."));
        }
    }
    Ok(())
}
/// The ports that other computers on the network can reach.
fn open_ports(model: &Value) -> Option<String> {
    let mut ports: Vec<_> = model["services"]
        .as_object()?
        .values()
        .flat_map(|s| s["ports"].as_array().into_iter().flatten())
        .filter(|p| super::published(p).is_some_and(|(_, open)| open))
        .filter_map(|p| p["published"].as_str())
        .collect();
    ports.sort_unstable();
    ports.dedup();
    let many = ports.len() > 1;
    (!ports.is_empty()).then(|| {
        format!(
            "{} {} can be opened from other computers on your network. To allow only this computer, write 127.0.0.1: in front of the port in the YAML.",
            if many { "Ports" } else { "Port" },
            ports.join(", ")
        )
    })
}
/// Only a port in use is a conflict. Docker may open low ports that StackLab itself may not.
fn busy<T>(attempt: std::io::Result<T>) -> bool {
    attempt.is_err_and(|e| {
        e.kind() == std::io::ErrorKind::AddrInUse
            || cfg!(windows) && e.kind() == std::io::ErrorKind::PermissionDenied
    })
}

pub(super) fn check_ports(model: &Value, rows: &[Container]) -> Result<()> {
    let mut seen = HashSet::new();
    for (name, svc) in model["services"].as_object().ok_or(INVALID)? {
        for port in svc["ports"].as_array().into_iter().flatten() {
            let Some(host) = port["published"].as_str() else {
                continue;
            };
            let Ok(n) = host.parse::<u16>() else { continue };
            let proto = port["protocol"].as_str().unwrap_or("tcp");
            if !seen.insert((n, proto)) {
                return Err(format!("Port {n}/{proto} is published more than once."));
            }
            let owned = rows.iter().any(|row| {
                row.compose_project.as_deref() == model["name"].as_str()
                    && row.compose_service.as_ref() == Some(name)
                    && row.state == "running"
                    && row
                        .ports
                        .iter()
                        .any(|p| p.host == host && p.target.ends_with(proto))
            });
            let local = std::net::IpAddr::from([127, 0, 0, 1]);
            let host_ip = super::published(port).map_or(local, |(host, _)| host);
            let taken = [local, host_ip].into_iter().any(|ip| match proto {
                "tcp" => busy(std::net::TcpListener::bind((ip, n))),
                "udp" => busy(std::net::UdpSocket::bind((ip, n))),
                _ => false,
            });
            if !owned && taken {
                return Err(format!(
                    "Host port {n}/{proto} for {name} is unavailable. Free it or edit the mapping."
                ));
            }
        }
    }
    Ok(())
}
fn keys(value: &Value) -> Vec<&String> {
    value
        .as_object()
        .into_iter()
        .flat_map(|m| m.keys())
        .collect()
}
fn preview(d: &Docker, file: &Path, model: &Value) -> Result<Value> {
    let rows = d.list()?;
    // Query only volume names, never label values or mount paths.
    let restored = super::super::run(
        &d.socket,
        &[
            "volume",
            "ls",
            "--quiet",
            "--filter",
            "label=stacklab.restore",
        ],
    );
    let mut result = describe(model, &rows, restored.as_deref().unwrap_or(""));
    if let Some(project) = model["name"].as_str() {
        if let Some(folder) = d.namesake(project, file.parent().ok_or(STALE)?)? {
            result["blocked"] = shared(project, &folder).into();
        }
    }
    if restored.is_err() {
        result["volumeWarning"] = json!("Restored volume labels unavailable on this runtime.");
    }
    Ok(result)
}
fn describe(model: &Value, rows: &[Container], restored: &str) -> Value {
    let project = &model["name"];
    let mut services = vec![];
    for (name, s) in model["services"].as_object().into_iter().flatten() {
        let ports = s["ports"]
            .as_array()
            .into_iter()
            .flatten()
            .map(|p| {
                format!(
                    "{}:{} → {}/{}",
                    p["host_ip"].as_str().unwrap_or("*"),
                    p["published"].as_str().unwrap_or("auto"),
                    p["target"],
                    p["protocol"].as_str().unwrap_or("tcp")
                )
            })
            .collect::<Vec<_>>();
        let mounts = s["volumes"]
            .as_array()
            .into_iter()
            .flatten()
            .map(|m| {
                let key = m["source"].as_str().unwrap_or("");
                let source = if m["type"] == "volume" {
                    model["volumes"][key]["name"].as_str().unwrap_or(key)
                } else if m["type"] == "bind" {
                    key
                } else {
                    m["type"].as_str().unwrap_or("mount")
                };
                format!(
                    "{}{} → {} ({})",
                    source,
                    if m["type"] == "volume" && restored.lines().any(|v| v == source) {
                        " [restored]"
                    } else if m["type"] == "volume" && model["volumes"][key]["external"] == true {
                        " [external]"
                    } else {
                        ""
                    },
                    m["target"].as_str().unwrap_or("?"),
                    if m["read_only"] == true { "ro" } else { "rw" }
                )
            })
            .collect::<Vec<_>>();
        let instances = rows
            .iter()
            .filter(|r| {
                r.compose_project.as_deref() == project.as_str()
                    && r.compose_service.as_ref() == Some(name)
            })
            .map(|r| json!({"id":r.id,"name":r.name,"state":r.state}))
            .collect::<Vec<_>>();
        let networks = if s["network_mode"] == "none" {
            json!(["None (isolated)"])
        } else {
            json!(keys(&s["networks"])
                .into_iter()
                .map(|k| {
                    let n = &model["networks"][k];
                    if n["external"] == true {
                        format!("{} [external]", n["name"].as_str().unwrap_or(k))
                    } else {
                        k.clone()
                    }
                })
                .collect::<Vec<_>>())
        };
        services.push(json!({
            "name":name, "image":s["image"].as_str().unwrap_or("Build required"),
            "build":s.get("build").map(|b|format!("{} · {}",b["context"].as_str().unwrap_or("?"),b["dockerfile"].as_str().unwrap_or("Dockerfile"))),
            "profiles":s["profiles"],"ports":ports,"mounts":mounts,"networks":networks,
            "dependencies":keys(&s["depends_on"]),"instances":instances
        }));
    }
    json!({"name":project,"services":services,"blocked":review(model).err(),"notice":open_ports(model),"conflict":check_names(model,rows).and_then(|()| check_ports(model,rows)).err()})
}

impl Selection {
    pub fn open(d: &Docker, path: PathBuf) -> Result<Self> {
        if !matches!(
            path.extension().and_then(|s| s.to_str()),
            Some("yml" | "yaml")
        ) {
            return Err("Choose a .yaml or .yml file.".into());
        }
        let revision = digest(&read(&path)?);
        Ok(Self {
            token: uuid::Uuid::new_v4().to_string(),
            path,
            server: d.server.clone(),
            generation: d.connection.generation.clone(),
            revision,
            model: None,
        })
    }

    pub fn handle(
        &mut self,
        d: &Docker,
        request: Request,
        confirm: impl Fn(String) -> bool,
    ) -> Result<Value> {
        let op = request.operation.as_str();
        if !request.valid()
            || self.server != d.server
            || self.generation != d.connection.generation
            || (op != "open" && request.token.as_ref() != Some(&self.token))
        {
            return Err(STALE.into());
        }
        let file = &self.path;
        let mut yaml = read(file)?;
        if digest(&yaml) != self.revision {
            return Err(STALE.into());
        }
        if op == "edit" {
            let plain = yaml.replace("\r\n", "");
            if plain.contains('\r') || (yaml.contains("\r\n") && plain.contains('\n')) {
                return Err("This file mixes line endings. Normalize them in your editor before editing in StackLab.".into());
            }
            if !confirm(format!(
                "Show the original YAML from {}? It may contain secrets.",
                file.display()
            )) {
                return Err(CANCELLED.into());
            }
            return Ok(json!({"yaml":yaml}));
        }
        let mut message = String::new();
        if let Some(mut draft) = request.yaml {
            if yaml.contains("\r\n") && !yaml.replace("\r\n", "").contains('\n') {
                draft = draft.replace("\r\n", "\n").replace('\n', "\r\n");
            }
            if draft.len() > LIMIT {
                return Err("Edited YAML exceeds 1 MiB.".into());
            }
            let question=format!("Validate edits to {}? Compose may read referenced files. Continue only with trusted YAML.",file.display());
            if !confirm(question) {
                return Err(CANCELLED.into());
            }
            let model = resolve(&d.socket, file, draft.clone(), &request.profiles)?;
            if op == "validate" {
                return Ok(json!({"preview":preview(d,file,&model)?}));
            }
            if !confirm(format!(
                "Replace {} with the validated YAML? This will not recreate containers.",
                file.display()
            )) {
                return Err(CANCELLED.into());
            }
            replace(file, self.revision, &draft)?;
            self.revision = digest(&draft);
            yaml = draft;
            message = "Saved YAML. Running containers are unchanged.".into();
        }
        let available = compose(
            &d.socket,
            file.parent().ok_or(STALE)?,
            &["config", "--profiles"],
            yaml.clone(),
        )
        .unwrap_or_default();
        let profiles: Vec<_> = available
            .lines()
            .map(str::trim)
            .filter(|p| super::safe(p))
            .collect();
        let resolved = resolve(&d.socket, file, yaml, &request.profiles);
        let mut result = json!({"available":profiles,"selected":request.profiles,"token":self.token,"file":file.file_name().unwrap_or_default().to_string_lossy(),"dotenv":file.with_file_name(".env").is_file()});
        match resolved {
            Ok(model) => {
                let fingerprint = digest(&model.to_string());
                if matches!(op, "build" | "up" | "down" | "stop" | "restart") {
                    if self.model != Some(fingerprint) {
                        return Err("Resolved configuration changed. Refresh the preview.".into());
                    }
                    message =
                        d.project_action(file, op, Some(&model), &request.profiles, confirm)?;
                }
                self.model = Some(fingerprint);
                result["preview"] = preview(d, file, &model)?;
                if model["services"] == json!({}) && !profiles.is_empty() {
                    result["preview"]["blocked"] =
                        json!("Select a profile to activate its services.");
                }
            }
            Err(error) => {
                self.model = None;
                result["error"] = Value::String(error);
            }
        }
        result["message"] = Value::String(message);
        Ok(result)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn redacts_secrets_and_describes_mounts() {
        let model = json!({"name":"demo","services":{"api":{"image":"app","environment":{"KEY":"private-value"},"depends_on":{"db":{}},"volumes":[{"type":"volume","source":"data","target":"/app","read_only":true}]},"db":{"image":"db"}},"volumes":{"data":{"name":"demo_data"}}});
        let preview = describe(&model, &[], "demo_data");
        assert!(!preview.to_string().contains("private-value"));
        assert_eq!(
            preview["services"][0]["mounts"][0],
            "demo_data [restored] → /app (ro)"
        );
        assert_eq!(preview["services"][0]["dependencies"][0], "db");
    }
    #[test]
    fn save_preserves_unrelated_text_and_rejects_concurrent_edits() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("docker-compose.yml");
        let original = "# header\r\nservices:\r\n  web: {image: 'app:1'} # preserve\r\n";
        fs::write(&path, original).unwrap();
        let changed = original.replace("app:1", "app:2");
        replace(&path, digest(original), &changed).unwrap();
        assert!(replace(&path, digest(original), "bad").is_err());
        assert_eq!(read(&path).unwrap(), changed);
    }
    #[test]
    fn duplicate_ports() {
        let model = json!({"services":{"a":{"ports":[{"published":"30123"}]},"b":{"ports":[{"published":"30123"}]}}});
        assert!(check_ports(&model, &[]).is_err());
    }
    #[test]
    fn names_and_open_ports_are_explained() {
        let mut model = json!({"name":"two","services":{"server":{"container_name":"consul-server","ports":[{"published":"8600","target":8500},{"host_ip":"127.0.0.1","published":"9000","target":1}]}}});
        let notice = open_ports(&model).unwrap();
        assert!(notice.starts_with("Port 8600 can"), "{notice}");
        let row: Container = Container {
            name: "consul-server".into(),
            compose_project: Some("one".into()),
            compose_service: Some("server".into()),
            ..Default::default()
        };
        assert!(check_names(&model, std::slice::from_ref(&row))
            .unwrap_err()
            .contains("consul-server already exists"));
        model["name"] = json!("one");
        assert!(check_names(&model, &[row]).is_ok());
    }
    #[test]
    fn request_is_scoped() {
        let check = |v| serde_json::from_value::<Request>(v).is_ok_and(|r| r.valid());
        assert!(check(json!({"operation":"open"})));
        assert!(!check(json!({"operation":"open","path":"/tmp/something"})));
        assert!(!check(json!({"operation":"down"})));
        assert!(!check(
            json!({"operation":"save","token":uuid::Uuid::new_v4().to_string(),"yaml":""})
        ));
        assert!(include_str!("../../../permissions/desktop.toml").contains("\"compose_workspace\""));
    }

    #[cfg(target_os = "linux")]
    #[test]
    #[ignore = "requires local StackLab Engine, Compose and alpine:3.21"]
    fn live_workspace() -> Result<()> {
        use crate::domain::engine::Engine;
        let d = Docker::connect(Engine::Native)?;
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("compose.yaml");
        let name = format!("slcompose{}", uuid::Uuid::new_v4().simple());
        let yaml=format!("name: {name}\n# do not rewrite\nservices:\n  web:\n    profiles: [dev]\n    volumes: [\"./compose.yaml:/config:ro\"]\n    image: alpine:3.21\n    network_mode: none\n    command: [sh, -c, 'echo ready && exec sleep 300']\n    environment:\n      TOKEN: \u{24}{{TOKEN}}\n");
        fs::write(&path, &yaml).unwrap();
        let dotenv = dir.path().join(".env");
        fs::write(&dotenv, "TOKEN=private-value\n").unwrap();
        let mut selection = Selection::open(&d, path.clone())?;
        let token = selection.token.clone();
        let request = |op: &str, body: Option<String>| Request {
            operation: op.into(),
            token: (op != "open").then(|| token.clone()),
            yaml: body,
            profiles: if op == "open" {
                vec![]
            } else {
                vec!["dev".into()]
            },
        };
        let result = (|| {
            let preview = selection.handle(&d, request("open", None), |_| true)?;
            if preview["preview"]["name"] != name || preview.to_string().contains("private-value") {
                return Err(format!("Invalid preview: {:?}", preview["error"]));
            }
            assert_eq!(preview["available"], json!(["dev"]));
            assert_eq!(preview["preview"]["services"], json!([]));
            selection.handle(&d, request("refresh", None), |_| true)?;
            let bad = selection.handle(&d, request("save", Some("services: [".into())), |_| true);
            if bad.is_ok() || read(&path)? != yaml {
                return Err("Invalid save accepted".into());
            }
            let changed = yaml.replace("sleep 300", "sleep 280");
            selection.handle(&d, request("validate", Some(changed.clone())), |_| true)?;
            selection.handle(&d, request("save", Some(changed.clone())), |_| true)?;
            if read(&path)? != changed {
                return Err("Edited source changed".into());
            }
            fs::write(&dotenv, "TOKEN=changed\n").unwrap();
            if selection
                .handle(&d, request("up", None), |_| false)
                .unwrap_err()
                != "Resolved configuration changed. Refresh the preview."
            {
                return Err("Environment change missed".into());
            }
            selection.handle(&d, request("refresh", None), |_| true)?;
            for op in ["up", "restart", "stop", "up", "down"] {
                let view = selection
                    .handle(&d, request(op, None), |text| text.contains(&name))
                    .map_err(|e| format!("{op}: {e}"))?;
                let instances = view["preview"]["services"][0]["instances"]
                    .as_array()
                    .ok_or("Missing instances")?;
                if op == "down" && !instances.is_empty() {
                    return Err("Down left containers".into());
                }
                if op == "up" {
                    let id = instances[0]["id"].as_str().ok_or("No running container")?;
                    if !d.recent(id)?.iter().any(|l| l.contains("ready")) {
                        return Err("Service logs missing".into());
                    }
                }
            }
            Ok(())
        })();
        if result.is_err() {
            let _ = compose(&d.socket, dir.path(), &["--profile", "dev", "down"], yaml);
        }
        result
    }
}

#[cfg(target_os = "linux")]
#[test]
#[ignore = "requires the Docker Compose CLI, no daemon"]
fn advanced_config_roundtrip() -> Result<()> {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("compose.yaml");
    fs::write(dir.path().join("Dockerfile"), "FROM scratch").unwrap();
    let yaml = r#"name: sample
services:
  api:
    profiles: [dev]
    build:
      context: .
      args: {TOKEN: private-value}
    volumes: ["./Dockerfile:/src:ro", "shared:/data"]
    networks: [lan]
networks:
  lan: {external: true, name: existing-lan}
volumes:
  shared: {external: true, name: existing-volume}
"#;
    let config = |profiles: &[String]| resolve("unix:///nonexistent", &path, yaml.into(), profiles);
    assert_eq!(config(&[])?["services"], json!({}));
    let model = config(&["dev".into()])?;
    let (_, _, summary) = review(&model)?;
    assert!(
        summary.contains("read-only bind")
            && summary.contains("existing-lan")
            && summary.contains("existing-volume")
    );
    let preview = describe(&model, &[], "");
    assert!(!preview.to_string().contains("private-value") && !summary.contains("private-value"));
    assert!(preview.to_string().contains("existing-volume [external]"));
    super::check_paths(dir.path(), &model, true)?;
    super::check_paths(dir.path(), &model, false)?;
    let mut frozen = model.clone();
    frozen["services"]["api"]
        .as_object_mut()
        .unwrap()
        .remove("profiles");
    assert_eq!(
        resolve("unix:///nonexistent", &path, frozen.to_string(), &[])?,
        frozen
    );
    Ok(())
}

#[test]
fn reject_paths_outside_project_and_unsafe_options() {
    let root = tempfile::tempdir().unwrap();
    let dir = root.path().join("project");
    fs::create_dir(&dir).unwrap();
    fs::write(root.path().join("Dockerfile"), "FROM scratch").unwrap();
    let mut model = json!({"name":"demo","services":{"app":{"build":{"context":".","dockerfile":"../Dockerfile"},"volumes":[{"type":"bind","source":"..","target":"/data"}]}}});
    assert!(super::check_paths(&dir, &model, true).is_err());
    assert!(super::check_paths(&dir, &model, false).is_err());
    #[cfg(unix)]
    {
        std::os::unix::fs::symlink(root.path(), dir.join("escape")).unwrap();
        model["services"]["app"]["volumes"][0]["source"] = json!("escape");
        assert!(super::check_paths(&dir, &model, false).is_err());
    }
    model["services"]["app"]["build"]["privileged"] = json!(true);
    assert!(review(&model).is_err());
    for profile in ["*", "--help", "dev,prod", ""] {
        let request:Request=serde_json::from_value(json!({"operation":"refresh","token":uuid::Uuid::new_v4().to_string(),"profiles":[profile]})).unwrap();
        assert!(!request.valid());
    }
}

impl Selection {
    pub fn backup_model(&self, d: &Docker, token: &str, profiles: &[String]) -> Result<Value> {
        if self.token != token
            || self.server != d.server
            || self.generation != d.connection.generation
        {
            return Err(STALE.into());
        }
        let yaml = read(&self.path)?;
        if digest(&yaml) != self.revision {
            return Err(STALE.into());
        }
        let model = resolve(&d.socket, &self.path, yaml, profiles)?;
        if self.model != Some(digest(&model.to_string())) {
            return Err(STALE.into());
        }
        Ok(model)
    }
}
