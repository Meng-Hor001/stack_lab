use stacklab_engine::Runtime;

fn execute() -> Result<(), String> {
    let args: Vec<_> = std::env::args().skip(1).collect();
    let usage = "Usage: stacklab-engine doctor|setup|start|status|socket|stop";
    if args.len() != 1 {
        return Err(usage.into());
    }
    let engine = Runtime::current()?;
    match args[0].as_str() {
        "setup" => {
            if let Some(plan) = stacklab_engine::setup::InstallPlan::current() {
                println!("Install {} and dependencies system-wide with pacman? Type yes to authorize the installer.", plan.packages().join(", "));
                let mut answer = String::new();
                std::io::stdin()
                    .read_line(&mut answer)
                    .map_err(|e| e.to_string())?;
                if answer.trim() != "yes" {
                    return Err("Cancelled.".into());
                }
                plan.install()?;
            }
            let issues = engine.problems();
            if !issues.is_empty() {
                return Err(issues.join("\n"));
            }
            println!("Prerequisites ready. Run stacklab-engine start.");
        }
        "doctor" => {
            println!("StackLab socket  {}", engine.socket());
            let issues = engine.problems();
            if !issues.is_empty() {
                return Err(issues.join("\n"));
            }
            println!("Runtime tools and user session available.");
        }
        "start" => {
            engine.start()?;
            println!("Ready  {}", engine.socket());
        }
        "status" => {
            if !engine.ready()? {
                return Err("Engine unavailable. Run stacklab-engine doctor.".into());
            }
            println!("Ready  {}", engine.socket());
        }
        "socket" => println!("{}", engine.socket()),
        "stop" => {
            engine.stop()?;
            println!("API service stopped. Containers may still be running.");
        }
        _ => return Err(usage.into()),
    }
    Ok(())
}

fn main() -> std::process::ExitCode {
    match execute() {
        Ok(()) => std::process::ExitCode::SUCCESS,
        Err(message) => {
            eprintln!("{message}");
            std::process::ExitCode::FAILURE
        }
    }
}
