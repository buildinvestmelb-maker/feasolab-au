import { runMonteCarloSimulation } from './monteCarlo';
import type { FeasibilityInputs } from './types';

self.onmessage = (event: MessageEvent<{ requestId: number; inputs: FeasibilityInputs }>) => {
  const { requestId, inputs } = event.data;
  try {
    const result = runMonteCarloSimulation(inputs);
    self.postMessage({ requestId, ok: true, result });
  } catch (err) {
    self.postMessage({
      requestId,
      ok: false,
      error: err instanceof Error ? err.message : 'Monte Carlo simulation failed.',
    });
  }
};
