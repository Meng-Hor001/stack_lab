// The encrypted stream contains the resolved model followed by length-prefixed
// container and volume archives in sorted key order. Never extract archive paths.
use super::super::{backup, run, volume};
use super::{compose, review, Docker, Path, Result, Value};
use age::secrecy::SecretString;
use serde_json::json;
use std::{
    collections::BTreeMap,
    fs::{self, File},
    io::{self, Read, Write},
    path::PathBuf,
};

const IO: &str = "Project archive I/O failed. Check permissions and available disk space.";
const BAD: &str = "Wrong password, damaged archive or unsupported project format.";
const STOP:&str="Stop the complete project first. Each selected service needs exactly one stopped container with matching named volumes.";
const MAGIC: &[u8] = b"StackLab project v1\n";

fn keys(m: &Value, kind: &str) -> Vec<String> {
    let mut v: Vec<_> = m[kind]
        .as_object()
        .into_iter()
        .flat_map(|o| o.keys().cloned())
        .collect();
    v.sort();
    v
}

fn validate(m: &Value) -> Result<()> {
    review(m)?;
    if keys(m, "volumes").len() > 64
        || m["services"].as_object().ok_or(BAD)?.values().any(|s| {
            s["volumes"]
                .as_array()
                .into_iter()
                .flatten()
                .any(|v| v["type"] != "volume")
        })
    {
        return Err(
            "Project backups support up to 64 named volumes. Host bind mounts cannot be archived."
                .into(),
        );
    }
    Ok(())
}

fn members(d: &Docker, m: &Value) -> Result<BTreeMap<String, (String, String)>> {
    let mut rows = BTreeMap::new();
    for row in d
        .list()?
        .into_iter()
        .filter(|r| r.compose_project.as_deref() == m["name"].as_str())
    {
        let key = row.compose_service.ok_or(STOP)?;
        if !matches!(row.state.as_str(), "exited" | "created") || rows.contains_key(&key) {
            return Err(STOP.into());
        }
        let expected = &m["services"][&key]["volumes"];
        let raw = run(
            &d.socket,
            &[
                "container",
                "inspect",
                "--format",
                "{{json .Mounts}}",
                &row.id,
            ],
        )?;
        let mounts: Vec<Value> = serde_json::from_str(&raw).map_err(|_| STOP)?;
        if mounts.len() != expected.as_array().map_or(0, Vec::len)
            || mounts.iter().any(|a| {
                a["Type"] != "volume"
                    || !expected.as_array().into_iter().flatten().any(|v| {
                        a["Name"] == m["volumes"][v["source"].as_str().unwrap_or("")]["name"]
                            && a["Destination"] == v["target"]
                    })
            })
        {
            return Err(STOP.into());
        }
        rows.insert(key, (row.id, row.started));
    }
    if !rows.keys().eq(keys(m, "services").iter()) {
        return Err(STOP.into());
    }
    Ok(rows)
}

fn append(out: &mut impl Write, path: &Path) -> Result<()> {
    let mut f = File::open(path).map_err(|_| IO)?;
    let size = f.metadata().map_err(|_| IO)?.len();
    out.write_all(&size.to_be_bytes()).map_err(|_| IO)?;
    if io::copy(&mut f, out).map_err(|_| IO)? != size {
        return Err(IO.into());
    }
    Ok(())
}

fn seal(path: &Path, password: SecretString, model: &Value, parts: &[PathBuf]) -> Result<()> {
    let mut tmp = tempfile::NamedTempFile::new_in(path.parent().ok_or(IO)?).map_err(|_| IO)?;
    let mut out = age::Encryptor::with_user_passphrase(password)
        .wrap_output(tmp.as_file_mut())
        .map_err(|_| IO)?;
    let bytes = serde_json::to_vec(model).map_err(|_| BAD)?;
    if bytes.len() > 4 * 1024 * 1024 {
        return Err(BAD.into());
    }
    out.write_all(MAGIC)
        .and_then(|_| out.write_all(&(bytes.len() as u32).to_be_bytes()))
        .and_then(|_| out.write_all(&bytes))
        .map_err(|_| IO)?;
    for part in parts {
        append(&mut out, part)?;
    }
    out.finish().and_then(|f| f.sync_all()).map_err(|_| IO)?;
    tmp.persist_noclobber(path)
        .map_err(|_| "Choose an unused .slproject filename.")?;
    Ok(())
}

pub fn save(d: &Docker, m: &Value, path: &Path, password: SecretString) -> Result<()> {
    validate(m)?;
    let before = members(d, m)?;
    let dir = tempfile::tempdir().map_err(|_| IO)?;
    let mut parts = vec![];
    for (id, _) in before.values() {
        let part = dir.path().join(parts.len().to_string());
        d.backup(id, &part)?;
        parts.push(part);
    }
    for key in keys(m, "volumes") {
        let name = m["volumes"][key]["name"].as_str().ok_or(BAD)?;
        let info = d.volume_info(name, None)?;
        let part = dir.path().join(parts.len().to_string());
        d.save_volume(
            name,
            info["CreatedAt"].as_str().ok_or(STOP)?,
            &part,
            &volume::Job::default(),
        )?;
        parts.push(part);
    }
    if before != members(d, m)? {
        return Err(STOP.into());
    }
    seal(path, password, m, &parts)
}

pub struct Archive {
    pub model: Value,
    dir: tempfile::TempDir,
    images: Vec<String>,
}
pub fn open(path: &Path, password: SecretString) -> Result<Archive> {
    if !path.is_file() {
        return Err(BAD.into());
    }
    let dec = age::Decryptor::new(File::open(path).map_err(|_| IO)?).map_err(|_| BAD)?;
    let mut identity = age::scrypt::Identity::new(password);
    identity.set_max_work_factor(20);
    let mut input = dec
        .decrypt(std::iter::once(&identity as _))
        .map_err(|_| BAD)?;
    let mut magic = [0; MAGIC.len()];
    let mut len = [0; 4];
    input
        .read_exact(&mut magic)
        .and_then(|_| input.read_exact(&mut len))
        .map_err(|_| BAD)?;
    let size = u32::from_be_bytes(len) as usize;
    if magic != MAGIC || size > 4 * 1024 * 1024 {
        return Err(BAD.into());
    }
    let mut bytes = vec![0; size];
    input.read_exact(&mut bytes).map_err(|_| BAD)?;
    let model: Value = serde_json::from_slice(&bytes).map_err(|_| BAD)?;
    validate(&model)?;
    let dir = tempfile::tempdir().map_err(|_| IO)?;
    let mut images = vec![];
    let n = keys(&model, "services").len();
    for i in 0..n + keys(&model, "volumes").len() {
        let mut length = [0; 8];
        input.read_exact(&mut length).map_err(|_| BAD)?;
        let size = u64::from_be_bytes(length);
        let part = dir.path().join(i.to_string());
        if io::copy(
            &mut input.by_ref().take(size),
            &mut File::create(&part).map_err(|_| IO)?,
        )
        .map_err(|_| BAD)?
            != size
        {
            return Err(BAD.into());
        }
        if i < n {
            images.push(backup::read_header(&mut File::open(part).map_err(|_| IO)?)?);
        } else {
            volume::verify_archive(&part)?;
        }
    }
    if input.read(&mut [0]).map_err(|_| BAD)? != 0 {
        return Err(BAD.into());
    }
    Ok(Archive { model, dir, images })
}

impl Archive {
    pub fn summary(&self) -> String {
        format!(
            "{} · {} services · {} named volumes",
            self.model["name"].as_str().unwrap_or("?"),
            self.images.len(),
            keys(&self.model, "volumes").len()
        )
    }

    fn recovered(&self, name: &str) -> Result<Value> {
        let mut m = self.model.clone();
        m["name"] = json!(name);
        for key in keys(&m, "networks") {
            m["networks"][&key] = json!({"name":format!("{name}_{key}")});
        }
        for key in keys(&m, "volumes") {
            let target = format!("{name}_{key}");
            if !backup::valid_name(&target) {
                return Err("Volume name too long for a recovery copy.".into());
            }
            m["volumes"][&key] = json!({"name":target,"external":true});
        }
        for (i, key) in keys(&m, "services").iter().enumerate() {
            let svc = m["services"][key].as_object_mut().ok_or(BAD)?;
            svc.remove("build");
            svc.remove("profiles");
            // The original container may still use its name.
            svc.remove("container_name");
            svc.insert("image".into(), json!(self.images[i]));
        }
        validate(&m)?;
        Ok(m)
    }

    pub fn restore(self, d: &Docker, folder: &Path, name: &str) -> Result<String> {
        let m = self.recovered(name)?;
        let dir = folder.join(name);
        fs::create_dir(&dir).map_err(|_| "Choose a writable folder for the recovery copy.")?;
        let file = dir.join("compose.yaml");
        let yaml = serde_json::to_string_pretty(&m)
            .map_err(|_| BAD)?
            .replace('$', "$$");
        let mut tmp = tempfile::NamedTempFile::new_in(&dir).map_err(|_| IO)?;
        tmp.write_all(yaml.as_bytes()).map_err(|_| IO)?;
        tmp.persist_noclobber(&file).map_err(|_| IO)?;
        let resolved = super::workspace::resolve(&d.socket, &file, yaml.clone(), &[])?;
        validate(&resolved)?;
        if resolved["name"] != name
            || keys(&resolved, "services") != keys(&m, "services")
            || d.list()?
                .iter()
                .any(|r| r.compose_project.as_deref() == Some(name))
        {
            return Err(BAD.into());
        }
        for i in 0..self.images.len() {
            d.verify()?;
            let mut part = File::open(self.dir.path().join(i.to_string())).map_err(|_| IO)?;
            backup::read_header(&mut part)?;
            backup::transfer(&d.socket, &part, None)?;
        }
        for (i, key) in keys(&m, "volumes").iter().enumerate() {
            let part = self.dir.path().join((i + self.images.len()).to_string());
            d.load_volume(
                m["volumes"][key]["name"].as_str().ok_or(BAD)?,
                &part,
                &volume::Job::default(),
                |_| true,
            )?;
        }
        d.verify()?;
        compose(
            &d.socket,
            &dir,
            &["create", "--no-build", "--pull", "never"],
            yaml,
        )
        .map_err(|_| "Could not create recovered services. Check Compose and the loaded images.")?;
        members(d, &m)?;
        Ok(format!(
            "Recovered stopped services. Review {} before starting.",
            file.display()
        ))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn recovery_rebinds_resources_and_rejects_host_data() {
        let mut archive = Archive {
            dir: tempfile::tempdir().unwrap(),
            images: vec![format!("sha256:{}", "a".repeat(64))],
            model: json!({"name":"demo","networks":{"app":{"name":"shared","external":true}},"volumes":{"data":{"name":"shared","external":true}},"services":{"db":{"container_name":"db","profiles":["dev"],"build":{"context":"."},"volumes":[{"type":"volume","source":"data","target":"/data"}]}}}),
        };
        let m = archive.recovered("copy").unwrap();
        assert_eq!(m["volumes"]["data"]["name"], "copy_data");
        assert_eq!(m["networks"]["app"]["name"], "copy_app");
        assert!(m["services"]["db"].get("build").is_none());
        assert!(m["services"]["db"].get("container_name").is_none());
        archive.model["services"]["db"]["volumes"][0] =
            json!({"type":"bind","source":"/","target":"/host"});
        assert!(validate(&archive.model).is_err());
    }

    #[test]
    fn archives_open_only_with_their_password() {
        let dir = tempfile::tempdir().unwrap();
        let (file, part) = (dir.path().join("a.slproject"), dir.path().join("part"));
        fs::write(&part, b"volume contents").unwrap();
        let password = |text: &str| SecretString::from(text.to_owned());
        let model = json!({"name":"demo"});
        seal(
            &file,
            password("correct horse"),
            &model,
            std::slice::from_ref(&part),
        )
        .unwrap();
        let sealed = fs::read(&file).unwrap();
        assert!(!sealed.windows(6).any(|bytes| bytes == b"volume"));

        let read = |bytes: &[u8], text: &str| -> Option<Vec<u8>> {
            let identity = age::scrypt::Identity::new(password(text));
            let mut out = vec![];
            age::Decryptor::new(bytes)
                .ok()?
                .decrypt(std::iter::once(&identity as _))
                .ok()?
                .read_to_end(&mut out)
                .ok()?;
            Some(out)
        };
        let plain = read(&sealed, "correct horse").unwrap();
        assert!(plain.starts_with(MAGIC) && plain.ends_with(b"volume contents"));
        assert!(read(&sealed, "wrong").is_none());
        let mut damaged = sealed.clone();
        *damaged.last_mut().unwrap() ^= 1;
        assert!(read(&damaged, "correct horse").is_none());
        assert_eq!(open(&file, password("wrong")).err().unwrap(), BAD);
    }

    #[cfg(target_os = "linux")]
    #[test]
    #[ignore = "requires local StackLab Engine and alpine:3.21"]
    fn live_recovery() -> Result<()> {
        use crate::domain::engine::Engine;
        let d = Docker::connect(Engine::Native)?;
        let root = tempfile::tempdir().unwrap();
        let name = format!("sltest{}", uuid::Uuid::new_v4().simple());
        let copy = format!("{name}copy");
        let file = root.path().join("compose.yaml");
        let yaml=format!("name: {name}\nservices:\n  web:\n    image: alpine:3.21\n    network_mode: none\n    volumes: [data:/data]\n    command: [sh, -c, 'if test -f /marker; then cat /marker /data/value; else echo layer >/marker; echo record >/data/value; fi']\nvolumes:\n  data: {{}}\n");
        let cli = |args: &[&str]| run(&d.socket, args);
        let mut loaded = None;
        let result = (|| -> Result<()> {
            let model = super::super::workspace::resolve(&d.socket, &file, yaml.clone(), &[])?;
            compose(
                &d.socket,
                root.path(),
                &["up", "--no-build", "--pull", "never"],
                yaml.clone(),
            )?;
            let path = root.path().join("test.slproject");
            let password = || SecretString::from("example test password".to_owned());
            save(&d, &model, &path, password()).map_err(|e| format!("save: {e}"))?;
            if open(&path, SecretString::from("incorrect".to_owned())).is_ok() {
                return Err("Wrong password accepted".into());
            }
            let archive = open(&path, password())?;
            loaded = Some(archive.images[0].clone());
            let len = fs::metadata(&path).unwrap().len();
            File::options()
                .write(true)
                .open(&path)
                .unwrap()
                .set_len(len - 1)
                .unwrap();
            if open(&path, password()).is_ok() {
                return Err("Truncation accepted".into());
            }
            archive
                .restore(&d, root.path(), &copy)
                .map_err(|e| format!("restore: {e}"))?;
            let id = cli(&[
                "ps",
                "-aq",
                "--filter",
                &format!("label=com.docker.compose.project={copy}"),
            ])?;
            let output = cli(&["start", "-a", &id])?;
            if output != "layer\nrecord" {
                return Err("Recovered data mismatch".into());
            }
            members(&d, &model)?;
            Ok(())
        })();
        for project in [&copy, &name] {
            if let Ok(ids) = cli(&[
                "ps",
                "-aq",
                "--filter",
                &format!("label=com.docker.compose.project={project}"),
            ]) {
                for id in ids.lines() {
                    let _ = cli(&["rm", "-f", id]);
                }
            }
            let _ = cli(&["volume", "rm", &format!("{project}_data")]);
        }
        if let Some(image) = loaded {
            let _ = cli(&["image", "rm", "--no-prune", &image]);
        }
        result
    }
}
