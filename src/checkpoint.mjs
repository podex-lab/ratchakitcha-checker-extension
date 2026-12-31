import fs from 'node:fs';
import path from 'node:path';

/**
 * Load checkpoint JSON from disk if present.
 */
export function loadCheckpoint(checkpointPath) {
  if (!checkpointPath || !fs.existsSync(checkpointPath)) {
    return {
      version: 1,
      updatedAt: null,
      results: {},
    };
  }

  try {
    const raw = fs.readFileSync(checkpointPath, 'utf8');
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object' && parsed.results && typeof parsed.results === 'object') {
      return {
        version: parsed.version || 1,
        updatedAt: parsed.updatedAt || null,
        results: parsed.results,
      };
    }
  } catch (err) {
    console.warn(`[WARN] Failed to parse checkpoint file ${checkpointPath}: ${err.message}. Starting fresh.`);
  }

  return {
    version: 1,
    updatedAt: null,
    results: {},
  };
}

/**
 * Atomically persist checkpoint JSON to disk (write temp file then rename).
 */
export function saveCheckpoint(checkpointPath, checkpointData) {
  const dir = path.dirname(checkpointPath);
  fs.mkdirSync(dir, { recursive: true });

  const payload = {
    version: 1,
    updatedAt: new Date().toISOString(),
    results: checkpointData.results || {},
  };

  const tmpPath = `${checkpointPath}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(payload, null, 2), 'utf8');
  fs.renameSync(tmpPath, checkpointPath);
}
