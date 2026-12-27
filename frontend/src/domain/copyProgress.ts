const steps = ["Review the summary…", "Saving the container files…", "Loading the files into StackLab Engine…",
  "Reading volume data…", "Copying volume data…", "Creating the container…"];

/** `stage` counts ten for each container before the current one, plus the step of the current one. */
export function copyProgress([stage, moved, total]: [number, number, number], names: string[]) {
  const text = steps[stage % 10] ?? steps[0], name = names[Math.floor(stage / 10)];
  const size = moved ? " " + (moved / 1048576).toFixed(1) + " MiB" : "";
  return (stage && names.length > 1 && name ? name + ": " : "") + text + size + (moved && total ? " · " + Math.floor(100 * moved / total) + "%" : "");
}

/** Only complete projects can be copied, and nothing may run while their volumes are read. */
export const copyable = (rows: { state: string }[]) => rows.length > 0 && rows.length <= 50 && rows.every(row => ["created", "exited"].includes(row.state));
