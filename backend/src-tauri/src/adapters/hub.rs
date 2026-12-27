//! Looks up public images on Docker Hub. Only the typed words leave this computer.
use super::updates::fetch;
use crate::domain::{resources::reference_ok, Result};
use serde::{Deserialize, Serialize};
use serde_json::Value;

const FAILED: &str = "Could not reach Docker Hub. Check your connection and try again.";

#[derive(Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case", deny_unknown_fields)]
pub enum Query {
    Search { text: String },
    Tags { name: String },
}
impl Query {
    pub fn valid(&self) -> bool {
        match self {
            Self::Search { text } => {
                (2..=100).contains(&text.trim().len()) && !text.chars().any(char::is_control)
            }
            Self::Tags { name } => {
                name.len() <= 200
                    && reference_ok(name)
                    && !name.contains(':')
                    && name.split('/').count() <= 2
            }
        }
    }
}

#[derive(Debug, Default, PartialEq, Serialize)]
pub struct Found {
    name: String,
    detail: String,
    stars: u64,
    pulls: u64,
    official: bool,
    /// Bytes of a tag and when it changed.
    size: u64,
    updated: String,
}

fn text(value: &Value, most: usize) -> String {
    value
        .as_str()
        .unwrap_or_default()
        .chars()
        .filter(|c| !c.is_control())
        .take(most)
        .collect()
}

fn parse(raw: &str, tags: bool) -> Result<Vec<Found>> {
    let data: Value = serde_json::from_str(raw).map_err(|_| FAILED)?;
    let rows = data["results"].as_array().ok_or(FAILED)?;
    Ok(rows
        .iter()
        .filter_map(|row| {
            let name = text(&row[if tags { "name" } else { "repo_name" }], 200);
            // The name becomes an image reference, so it has to look like one.
            reference_ok(&name).then(|| Found {
                name,
                detail: text(&row["short_description"], 300),
                stars: row["star_count"].as_u64().unwrap_or(0),
                pulls: row["pull_count"].as_u64().unwrap_or(0),
                official: row["is_official"] == true,
                size: row["full_size"].as_u64().unwrap_or(0),
                updated: text(&row["last_updated"], 40),
            })
        })
        .collect())
}

pub fn look(query: &Query) -> Result<Vec<Found>> {
    if !query.valid() {
        return Err("Enter at least two characters.".into());
    }
    let (address, tags) = match query {
        Query::Search { text } => {
            let words: String =
                url::form_urlencoded::byte_serialize(text.trim().as_bytes()).collect();
            (
                format!("search/repositories/?query={words}&page_size=25"),
                false,
            )
        }
        Query::Tags { name } => {
            let name = if name.contains('/') {
                name.clone()
            } else {
                format!("library/{name}")
            };
            (
                format!("repositories/{name}/tags?page_size=30&ordering=last_updated"),
                true,
            )
        }
    };
    let raw =
        fetch(&format!("https://hub.docker.com/v2/{address}"), "4000000").map_err(|_| FAILED)?;
    parse(&raw, tags)
}

#[test]
fn hub_answers_are_data() {
    let raw = r#"{"results":[{"repo_name":"redis","short_description":"Fast\u0007 store","star_count":3,"pull_count":9,"is_official":true},{"repo_name":"--privileged"},{"repo_name":"a b"},{}]}"#;
    let found = parse(raw, false).unwrap();
    assert_eq!(found.len(), 1);
    assert_eq!(
        (found[0].detail.as_str(), found[0].official),
        ("Fast store", true)
    );
    assert!(parse("<html>", false).is_err() && parse("{}", true).is_err());
    let search = |text: &str| Query::Search { text: text.into() }.valid();
    assert!(search("my app") && !search("a") && !search("a\nb"));
    let tags = |name: &str| Query::Tags { name: name.into() }.valid();
    assert!(tags("redis") && tags("bitnami/redis"));
    for bad in ["../x", "a/b/c", "a:b", "a?b", ""] {
        assert!(!tags(bad), "{bad}");
    }
}

#[test]
#[ignore = "asks Docker Hub"]
fn live_search() {
    let found = look(&Query::Search {
        text: "redis".into(),
    })
    .unwrap();
    assert!(
        found.iter().any(|f| f.name == "redis" && f.official),
        "{found:?}"
    );
    let tags = look(&Query::Tags {
        name: "redis".into(),
    })
    .unwrap();
    assert!(tags.len() > 5 && tags.iter().any(|t| t.size > 0));
}
