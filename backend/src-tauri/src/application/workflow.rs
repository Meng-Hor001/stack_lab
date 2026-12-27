// UI and CLI use one deliberately small, non-scriptable workflow language.
use super::Session;
use crate::{
    adapters::{requests::send, Docker},
    domain::{
        engine::{Engine, Lifecycle},
        requests::{Draft, Link, Request},
        valid_id, Action, Port, Result, CANCELLED, CONTAINER_GONE,
    },
};
use serde::{Deserialize, Serialize};
use std::{
    io::Read,
    sync::atomic::AtomicBool,
    time::{Duration, Instant},
};

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Check {
    path: String,
    expect: u16,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Workflow {
    engine: Engine,
    server: String,
    container: String,
    name: String,
    port: Port,
    start: bool,
    #[serde(default)]
    wait_ms: u64,
    checks: Vec<Check>,
}
#[derive(Serialize, Deserialize, Clone)]
pub struct Report {
    pub passed: bool,
    started: bool,
    steps: Vec<Step>,
}
#[derive(Serialize, Deserialize, Clone)]
struct Step {
    index: usize,
    expected: u16,
    actual: u16,
    ms: u128,
    passed: bool,
}

impl Workflow {
    fn parse(document: &str) -> Result<Self> {
        if document.len() > 16384 {
            return Err("Workflow exceeds 16 KiB.".into());
        }
        let w: Self = serde_json::from_str(document).map_err(|_| "Invalid workflow JSON.")?;
        if !valid_id(&w.container)
            || !w.port.local_tcp()
            || w.server.is_empty()
            || w.server.len() > 1024
            || w.name.is_empty()
            || w.name.len() > 128
            || w.name.chars().any(char::is_control)
            || w.wait_ms > 10000
            || !(1..=6).contains(&w.checks.len())
        {
            return Err(
                "Check the container, TCP mapping, delay (0–10000 ms) and 1–6 checks.".into(),
            );
        }
        for check in &w.checks {
            w.request(check)?;
        }
        Ok(w)
    }
    fn request(&self, check: &Check) -> Result<Request> {
        if !(100..=599).contains(&check.expect)
            || check.path.len() > 512
            || !check.path.starts_with('/')
            || check.path.starts_with("//")
            || check.path.contains(['?', '#', '\\'])
        {
            return Err(
                "Use a local path without query values and a valid expected status.".into(),
            );
        }
        Draft {
            redirects: false,
            form: vec![],
            files: vec![],
            id: uuid::Uuid::new_v4().to_string(),
            url: format!("http://127.0.0.1:{}{}", self.port.host, check.path),
            method: "GET".into(),
            params: vec![],
            headers: vec![],
            body: String::new(),
            format: "none".into(),
            auth: None,
            credential: None,
            link: None,
        }
        .validate()
    }
}

pub fn run(
    session: &Session<Docker>,
    document: &str,
    pin: Option<(Engine, &str, &str)>,
    confirm: impl FnOnce(String) -> bool,
) -> Result<Report> {
    let w = Workflow::parse(document)?;
    if pin.is_some_and(|(engine, id, _)| engine != w.engine || id != w.container) {
        return Err(CONTAINER_GONE.into());
    }
    let docker = session.reader(w.engine)?;
    if docker.server != w.server || pin.is_some_and(|(_, _, g)| g != docker.connection.generation) {
        return Err(CONTAINER_GONE.into());
    }
    let inspect = || {
        docker
            .inspect_one(&w.container)?
            .filter(|r| r.id == w.container && r.name == w.name && r.ports.contains(&w.port))
            .ok_or_else(|| CONTAINER_GONE.to_string())
    };
    let before = inspect()?;
    let start = before.state != "running";
    if start && (!w.start || !Action::Start.allowed(&before.state)) {
        return Err("Start this container first or enable start in the workflow.".into());
    }
    let lines = w
        .checks
        .iter()
        .map(|c| format!("GET {} → {}", c.path, c.expect))
        .collect::<Vec<_>>()
        .join("\n");
    if !confirm(format!("{}{} ({}) on {}\nhttp://127.0.0.1:{}\n{lines}\nNo credentials or retries. A started container stays running.",
        if start{"Start and check "}else{"Check "},w.name,&w.container[..12],w.engine.label(),w.port.host)){return Err(CANCELLED.into());}
    docker.verify()?;
    if inspect()? != before {
        return Err(CONTAINER_GONE.into());
    }
    if start {
        session.change(w.engine, &w.container, &w.name, Action::Start, |_| false)?;
        std::thread::sleep(Duration::from_millis(w.wait_ms));
    }
    let expected = inspect()?;
    if !start && before.started != expected.started {
        return Err(CONTAINER_GONE.into());
    }
    let link = Link {
        engine: w.engine,
        server: w.server.clone(),
        generation: docker.connection.generation.clone(),
        container: w.container.clone(),
        port: Port {
            ip: w.port.ip.clone(),
            host: w.port.host.clone(),
            target: w.port.target.clone(),
        },
    };
    let timer = Instant::now();
    let mut report = Report {
        passed: true,
        started: start,
        steps: vec![],
    };
    for (i, check) in w.checks.iter().enumerate() {
        if timer.elapsed() > Duration::from_secs(60) {
            return Err("Workflow time budget exhausted.".into());
        }
        let request = w.request(check)?;
        session.verify_link(&link, &request.url)?;
        let response = send(request, &AtomicBool::new(false))?;
        session.verify_link(&link, &response.url)?;
        if inspect()?.started != expected.started {
            return Err(CONTAINER_GONE.into());
        }
        let passed = check.expect == response.status;
        report.steps.push(Step {
            index: i + 1,
            expected: check.expect,
            actual: response.status,
            ms: response.ms,
            passed,
        });
        if !passed {
            report.passed = false;
            break;
        }
    }
    Ok(report)
}

pub fn cli(args: &[std::ffi::OsString]) -> Result<i32> {
    if args.len() != 2 {
        return Err("Usage: stacklab --run-workflow FILE or --check-workflow FILE".into());
    }
    let mut document = String::new();
    let file = std::fs::File::open(&args[1]).map_err(|_| "Cannot open workflow.")?;
    if !file.metadata().is_ok_and(|m| m.is_file()) {
        return Err("Choose a regular file.".into());
    }
    file.take(16385)
        .read_to_string(&mut document)
        .map_err(|_| "Cannot read workflow.")?;
    if args[0] == "--check-workflow" {
        let w = Workflow::parse(&document)?;
        println!(
            "{}",
            serde_json::json!({"valid":true,"checks":w.checks.len()})
        );
        return Ok(0);
    }
    let report = run(&Session::default(), &document, None, |_| true)?;
    println!(
        "{}",
        serde_json::to_string(&report).map_err(|_| "Cannot serialize report.")?
    );
    Ok(if report.passed { 0 } else { 1 })
}

#[test]
fn workflow_validation_precedes_start() {
    let mut doc = serde_json::json!({"engine":"local","server":"fixture","container":"a".repeat(64),"name":"orders","port":{"ip":"127.0.0.1","host":"18080","target":"8000/tcp"},"start":true,"checks":[{"path":"/orders/1","expect":200},{"path":"/orders/2","expect":404}]});
    assert!(Workflow::parse(&doc.to_string()).is_ok());
    for path in [
        "https://example.test",
        "//host",
        "/orders?token=test",
        "/a\nb",
        "/a#frag",
    ] {
        doc["checks"][1]["path"] = path.into();
        assert!(Workflow::parse(&doc.to_string()).is_err());
    }
    doc["checks"][1]["path"] = "/".into();
    doc["script"] = "run".into();
    assert!(Workflow::parse(&doc.to_string()).is_err());
}
