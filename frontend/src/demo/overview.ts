import type { HostMetrics } from "../domain/overview";
export const sample: HostMetrics = {
  cores: 8, cpu: 12, memory: [6.12e9, 16e9], disk: [61.95e9, 256e9], rx: 600000, tx: 125000,
};

// Twenty-one samples, one every two seconds, ending at the current sample.
const shape = [.45,.58,.52,.75,.82,.7,1,1.14,1.06,.94,1,1.18,1.35,1.28,1.18,1.12,1.05,1.07,1.12,1.06,1];
export const sampleHistory = shape.map((v, i) => ({
  time: i * 2000, rx: sample.rx! * v, tx: sample.tx! * (.6 + .4 * v),
}));
