import { logos } from "./logos.ts";

export type Logo = keyof typeof logos;

/** Image names that show each logo. The name is the last part of the image, without its registry, tag or digest. */
const names: Record<Logo, string> = {
  postgresql: "postgres postgresql postgis pgvector pgadmin4 pgbouncer", redis: "redis redis-stack redis-stack-server redisinsight",
  nginx: "nginx nginx-unprivileged nginx-proxy", mysql: "mysql mysql-server", mariadb: "mariadb", mongodb: "mongo mongodb mongo-express mongodb-community-server",
  nodedotjs: "node", python: "python", apachekafka: "kafka kafka-native cp-kafka cp-server cp-kafka-connect kafka-ui", rabbitmq: "rabbitmq",
  grafana: "grafana grafana-oss grafana-enterprise loki promtail tempo", prometheus: "prometheus alertmanager node-exporter pushgateway",
  elasticsearch: "elasticsearch", kibana: "kibana", logstash: "logstash", docker: "docker dind registry hello-world buildkit",
  traefikproxy: "traefik", caddy: "caddy", go: "golang",
  dotnet: "aspnet dotnet", wordpress: "wordpress", minio: "minio mc", influxdb: "influxdb", apache: "httpd", apachetomcat: "tomcat",
  vault: "vault", consul: "consul", gitlab: "gitlab-ce gitlab-ee gitlab-runner", gitea: "gitea",
  sonarqubeserver: "sonarqube", portainer: "portainer portainer-ce portainer-ee", adminer: "adminer", phpmyadmin: "phpmyadmin", natsdotio: "nats",
  apachecassandra: "cassandra", neo4j: "neo4j", clickhouse: "clickhouse clickhouse-server", ubuntu: "ubuntu", alpinelinux: "alpine",
  nextcloud: "nextcloud", n8n: "n8n", ollama: "ollama", supabase: "studio gotrue", metabase: "metabase", bun: "bun", kong: "kong kong-gateway",
  apacheairflow: "airflow", jaeger: "jaeger all-in-one", etcd: "etcd", timescale: "timescaledb timescaledb-ha", eclipsemosquitto: "eclipse-mosquitto mosquitto",
  hasura: "graphql-engine", strapi: "strapi", ghost: "ghost",
};
/** These names are too common to trust without their owner. */
const owned: Record<string, string> = { studio: "supabase", gotrue: "supabase", "all-in-one": "jaegertracing", mc: "minio", tempo: "grafana" };
const known = new Map(Object.entries(names).flatMap(([logo, list]) => list.split(" ").map(name => [name, logo as Logo] as const)));

/** The logo for an image such as docker.io/library/postgres:18. Unknown images, like your own, have none. */
export function imageLogo(image: string): Logo | undefined {
  const parts = image.split("@")[0].toLowerCase().split("/");
  const name = parts.pop()!.split(":")[0];
  if (Object.hasOwn(owned, name) && parts.at(-1) !== owned[name]) return;
  return known.get(name);
}
