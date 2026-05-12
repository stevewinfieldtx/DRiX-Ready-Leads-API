const express = require('express');
const { exec } = require('child_process');
const { promisify } = require('util');
const fs = require('fs').promises;
const path = require('path');
const crypto = require('crypto');

const execAsync = promisify(exec);
const app = express();
app.use(express.json());

const PORT = process.env.PORT || 3400;
const REPORTS_DIR = process.env.REPORTS_DIR || '/tmp/drix-reports';

// ═══════════════════════════════════════════════════════
// PERSONA SITE TAGS — maps persona type to maigret tags
// These control which subset of 3000+ sites get scanned
// ═══════════════════════════════════════════════════════

const PERSONA_TAGS = {
  technical: {
    tier1: ['coding', 'tech'],
    tier2: ['coding', 'tech', 'blog', 'writing', 'forum'],
    description: 'CTO, VP Engineering, Architect, DevOps Lead'
  },
  business: {
    tier1: ['blog', 'writing', 'video'],
    tier2: ['blog', 'writing', 'video', 'forum', 'news'],
    description: 'CMO, VP Sales, VP Marketing, Revenue Ops'
  },
  security: {
    tier1: ['coding', 'tech', 'forum'],
    tier2: ['coding', 'tech', 'forum', 'blog', 'writing', 'video'],
    description: 'CISO, VP Security, Security Architect, SOC Lead'
  },
  executive: {
    tier1: ['blog', 'writing', 'video', 'finance'],
    tier2: ['blog', 'writing', 'video', 'finance', 'forum', 'news'],
    description: 'CEO, COO, CFO, CRO, Board Member'
  },
  channel: {
    tier1: ['blog', 'writing', 'video'],
    tier2: ['blog', 'writing', 'video', 'forum', 'news', 'shopping'],
    description: 'Channel Director, VP Partners, Distribution'
  },
  general: {
    tier1: [],  // empty = top sites default
    tier2: [],
    description: 'Unknown or unclassified persona'
  }
};

// ═══════════════════════════════════════════════════════
// USERNAME EXTRACTION
// ═══════════════════════════════════════════════════════

function extractUsernames(linkedinUrl, email) {
  const candidates = [];

  // LinkedIn slug extraction
  if (linkedinUrl) {
    const match = linkedinUrl.match(/linkedin\.com\/in\/([^\/\?]+)/);
    if (match) {
      const rawSlug = match[1];
      candidates.push(rawSlug);

      // Strip trailing hash suffixes (e.g., john-smith-a1b2c3 -> john-smith)
      const cleaned = rawSlug.replace(/-[a-f0-9]{6,}$/i, '');
      if (cleaned !== rawSlug && cleaned.length > 2) {
        candidates.push(cleaned);
      }

      // No-separator version
      const noSep = rawSlug.replace(/[-_.]/g, '');
      if (noSep !== rawSlug) candidates.push(noSep);
    }
  }

  // Email prefix extraction
  if (email) {
    const prefix = email.split('@')[0];
    if (prefix && !candidates.includes(prefix)) {
      candidates.push(prefix);
    }

    // First-initial + last variant
    const parts = prefix.split(/[-_.]/);
    if (parts.length >= 2) {
      const firstInitialLast = parts[0][0] + parts[parts.length - 1];
      if (!candidates.includes(firstInitialLast) && firstInitialLast.length > 2) {
        candidates.push(firstInitialLast);
      }
    }
  }

  // Deduplicate and limit to 4 candidates
  return [...new Set(candidates)].slice(0, 4);
}

// ═══════════════════════════════════════════════════════
// MAIGRET SCAN RUNNER
// ═══════════════════════════════════════════════════════

async function runMaigretScan(usernames, personaType = 'general', tier = 1) {
  const scanId = crypto.randomUUID().slice(0, 8);
  const reportDir = path.join(REPORTS_DIR, scanId);
  await fs.mkdir(reportDir, { recursive: true });

  const persona = PERSONA_TAGS[personaType] || PERSONA_TAGS.general;
  const tags = tier === 2 ? persona.tier2 : persona.tier1;

  // Build maigret command
  const usernameArgs = usernames.join(' ');
  const tagArgs = tags.length > 0 ? `--tags ${tags.join(',')}` : '';
  const topSites = tags.length === 0 ? '--top-sites 50' : '';

  const cmd = [
    'timeout 180 maigret',
    usernameArgs,
    '--json ndjson',
    '--no-color',
    tagArgs,
    topSites,
    `--folderoutput ${reportDir}`
  ].filter(Boolean).join(' ');

  console.log(`[SCAN ${scanId}] Running: ${cmd}`);
  const startTime = Date.now();

  let stdout = '';
  let stderr = '';

  try {
    const result = await execAsync(cmd, {
      timeout: 180000,
      maxBuffer: 10 * 1024 * 1024
    });
    stdout = result.stdout;
    stderr = result.stderr;
  } catch (err) {
    // Maigret returns non-zero on some warnings — still check for results
    stdout = err.stdout || '';
    stderr = err.stderr || '';
    console.log(`[SCAN ${scanId}] Maigret exited with code ${err.code}, checking for results...`);
  }

  const elapsed = ((Date.now() - startTime) / 1000).toFixed(1);
  console.log(`[SCAN ${scanId}] Completed in ${elapsed}s`);

  // Parse JSON results from all report files
  const results = [];
  try {
    const files = await fs.readdir(reportDir);
    for (const file of files) {
      if (file.endsWith('_ndjson.json')) {
        const content = await fs.readFile(path.join(reportDir, file), 'utf8');
        const lines = content.trim().split('\n');
        for (const line of lines) {
          try {
            const record = JSON.parse(line);
            if (record.status && record.status.status === 'Claimed') {
              results.push({
                site: record.sitename,
                url: record.url_user,
                username: record.username,
                tags: record.status.tags || [],
                ids: record.status.ids || {},
                http_status: record.http_status,
                rank: record.rank
              });
            }
          } catch (e) {
            // Skip malformed lines
          }
        }
      }
    }
  } catch (e) {
    console.log(`[SCAN ${scanId}] Error reading results: ${e.message}`);
  }

  // Cleanup
  try { await fs.rm(reportDir, { recursive: true }); } catch (e) {}

  return {
    scan_id: scanId,
    usernames_scanned: usernames,
    persona_type: personaType,
    tier,
    tags_used: tags,
    elapsed_seconds: parseFloat(elapsed),
    total_found: results.length,
    accounts: results.sort((a, b) => (a.rank || 999999) - (b.rank || 999999))
  };
}

// ═══════════════════════════════════════════════════════
// API ROUTES
// ═══════════════════════════════════════════════════════

// Health check
app.get('/health', (req, res) => {
  res.json({
    status: 'ok',
    service: 'drix-maigret-api',
    version: '1.0.0',
    personas: Object.keys(PERSONA_TAGS)
  });
});

// POST /scan — Full scan with username extraction
app.post('/scan', async (req, res) => {
  try {
    const { linkedin_url, email, persona_type, tier } = req.body;

    if (!linkedin_url && !email) {
      return res.status(400).json({
        error: 'At least one of linkedin_url or email is required'
      });
    }

    // Step 1: Extract usernames
    const usernames = extractUsernames(linkedin_url, email);
    if (usernames.length === 0) {
      return res.status(400).json({
        error: 'Could not extract any usernames from the provided inputs'
      });
    }

    // Step 2: Classify persona (default to general)
    const persona = persona_type || 'general';
    if (!PERSONA_TAGS[persona]) {
      return res.status(400).json({
        error: `Unknown persona_type: ${persona}. Valid: ${Object.keys(PERSONA_TAGS).join(', ')}`
      });
    }

    // Step 3: Run scan
    const scanTier = tier || 1;
    console.log(`[API] Scan request: usernames=${usernames.join(',')} persona=${persona} tier=${scanTier}`);

    const result = await runMaigretScan(usernames, persona, scanTier);

    // Step 4: Add username resolution metadata
    result.username_resolution = {
      linkedin_slug: linkedin_url ? (linkedin_url.match(/\/in\/([^\/\?]+)/)?.[1] || null) : null,
      email_prefix: email ? email.split('@')[0] : null,
      candidates_generated: usernames
    };

    res.json(result);

  } catch (err) {
    console.error('[API] Scan error:', err);
    res.status(500).json({ error: 'Scan failed', detail: err.message });
  }
});

// POST /scan/raw — Direct scan with explicit usernames (skip extraction)
app.post('/scan/raw', async (req, res) => {
  try {
    const { usernames, tags, top_sites } = req.body;

    if (!usernames || !Array.isArray(usernames) || usernames.length === 0) {
      return res.status(400).json({ error: 'usernames array is required' });
    }

    const scanId = crypto.randomUUID().slice(0, 8);
    const reportDir = path.join(REPORTS_DIR, scanId);
    await fs.mkdir(reportDir, { recursive: true });

    const usernameArgs = usernames.slice(0, 4).join(' ');
    const tagArgs = tags && tags.length > 0 ? `--tags ${tags.join(',')}` : '';
    const topArg = !tagArgs && top_sites ? `--top-sites ${Math.min(top_sites, 500)}` : '';
    const defaultTop = !tagArgs && !topArg ? '--top-sites 50' : '';

    const cmd = [
      'timeout 180 maigret',
      usernameArgs,
      '--json ndjson',
      '--no-color',
      tagArgs,
      topArg,
      defaultTop,
      `--folderoutput ${reportDir}`
    ].filter(Boolean).join(' ');

    const startTime = Date.now();
    let stdout = '', stderr = '';

    try {
      const result = await execAsync(cmd, { timeout: 180000, maxBuffer: 10 * 1024 * 1024 });
      stdout = result.stdout; stderr = result.stderr;
    } catch (err) {
      stdout = err.stdout || ''; stderr = err.stderr || '';
    }

    const elapsed = ((Date.now() - startTime) / 1000).toFixed(1);
    const results = [];

    try {
      const files = await fs.readdir(reportDir);
      for (const file of files) {
        if (file.endsWith('_ndjson.json')) {
          const content = await fs.readFile(path.join(reportDir, file), 'utf8');
          for (const line of content.trim().split('\n')) {
            try {
              const record = JSON.parse(line);
              if (record.status?.status === 'Claimed') {
                results.push({
                  site: record.sitename,
                  url: record.url_user,
                  username: record.username,
                  tags: record.status.tags || [],
                  ids: record.status.ids || {},
                  http_status: record.http_status
                });
              }
            } catch (e) {}
          }
        }
      }
    } catch (e) {}

    try { await fs.rm(reportDir, { recursive: true }); } catch (e) {}

    res.json({
      scan_id: scanId,
      usernames_scanned: usernames.slice(0, 4),
      elapsed_seconds: parseFloat(elapsed),
      total_found: results.length,
      accounts: results
    });

  } catch (err) {
    console.error('[API] Raw scan error:', err);
    res.status(500).json({ error: 'Scan failed', detail: err.message });
  }
});

// GET /personas — List available persona types
app.get('/personas', (req, res) => {
  res.json(Object.entries(PERSONA_TAGS).map(([key, val]) => ({
    type: key,
    description: val.description,
    tier1_tags: val.tier1,
    tier2_tags: val.tier2
  })));
});

// ═══════════════════════════════════════════════════════
// START
// ═══════════════════════════════════════════════════════

app.listen(PORT, () => {
  console.log(`[DRiX Maigret API] Listening on port ${PORT}`);
  console.log(`[DRiX Maigret API] Personas: ${Object.keys(PERSONA_TAGS).join(', ')}`);
  console.log(`[DRiX Maigret API] Reports dir: ${REPORTS_DIR}`);
});
