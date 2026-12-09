/**
 * Settings for the owned browser, read from a small JSON file plus environment.
 *
 * A host Config schema would put these in the settings UI, but that contract is
 * tied to the loader's own schema package; a file keeps the plugin independent
 * and still lets a user tune the browser without editing code.
 *
 * File: %USERPROFILE%/.dsh/ai-work-pip.config.json (or DSH_HOME).
 * Env:  AI_WORK_PIP_HEADLESS / WIDTH / HEIGHT / QUALITY / KEEP_PROFILE
 *       override the file.
 *
 * @module dsh-ai-work-pip/config
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const DEFAULTS = { headless: true, width: 1280, height: 800, quality: 72, chromePath: '', keepProfile: false };

function configPath() {
  const home = process.env.DSH_HOME ?? path.join(os.homedir(), '.dsh');
  return path.join(home, 'ai-work-pip.config.json');
}

export function readConfig() {
  let file = {};
  try {
    const parsed = JSON.parse(fs.readFileSync(configPath(), 'utf8'));
    if (parsed !== null && typeof parsed === 'object') file = parsed;
  } catch {
    /* no file is the normal case */
  }
  const env = process.env;
  const pick = (name, fallback) => (env[`AI_WORK_PIP_${name}`] !== undefined ? env[`AI_WORK_PIP_${name}`] : file[name.toLowerCase()] ?? fallback);
  const bool = (value) => !(value === false || value === 'false' || value === '0' || value === 0);
  const size = (value, fallback) => {
    const parsed = Number(value);
    return Number.isFinite(parsed) && parsed > 0 ? Math.round(parsed) : fallback;
  };
  return {
    headless: bool(pick('HEADLESS', DEFAULTS.headless)),
    // Read by its camelCase file key: users write "keepProfile", while the
    // generic pick() helper would only find a lowercased "keepprofile".
    keepProfile: bool(
      env.AI_WORK_PIP_KEEP_PROFILE !== undefined
        ? env.AI_WORK_PIP_KEEP_PROFILE
        : file.keepProfile ?? DEFAULTS.keepProfile,
    ),
    width: size(pick('WIDTH', DEFAULTS.width), DEFAULTS.width),
    height: size(pick('HEIGHT', DEFAULTS.height), DEFAULTS.height),
    quality: Math.min(90, size(pick('QUALITY', DEFAULTS.quality), DEFAULTS.quality)),
    chromePath: typeof pick('CHROME_PATH', DEFAULTS.chromePath) === 'string' ? pick('CHROME_PATH', DEFAULTS.chromePath) : '',
    path: configPath(),
  };
}
