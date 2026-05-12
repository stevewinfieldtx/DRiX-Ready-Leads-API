# DRiX Maigret API

Digital footprint scanner for DRiX Ready Leads. Wraps [Maigret](https://github.com/soxoj/maigret) OSINT tool behind an Express API with persona-based site filtering and automatic username extraction.

## What it does

1. Takes a LinkedIn URL + email address
2. Extracts candidate usernames (LinkedIn slug, email prefix, variants)
3. Runs Maigret scan against persona-specific site subsets
4. Returns structured JSON of confirmed accounts with metadata

## API Endpoints

### `GET /health`
Health check. Returns service status and available persona types.

### `GET /personas`
Lists all persona types with their Tier 1 and Tier 2 site tag sets.

### `POST /scan`
Full scan with automatic username extraction.

```json
{
  "linkedin_url": "https://linkedin.com/in/donaldscottebg",
  "email": "donald.scott@ingrammicro.com",
  "persona_type": "channel",
  "tier": 1
}
```

**persona_type**: `technical`, `business`, `security`, `executive`, `channel`, `general`
**tier**: `1` (fast, focused) or `2` (deep dossier)

### `POST /scan/raw`
Direct scan with explicit usernames (skip extraction).

```json
{
  "usernames": ["donaldscottebg", "donald.scott"],
  "tags": ["blog", "writing", "video"],
  "top_sites": 100
}
```

## Deploy to Railway

1. Create a new Railway project
2. Connect this repo (or upload as a service)
3. Railway will detect the Dockerfile and build automatically
4. No environment variables required (PORT is auto-set by Railway)

The Dockerfile installs both Python 3.11 (for Maigret) and Node.js 20 (for the Express API).

## Local Development

```bash
# Requires Python 3.10+ and Node.js 18+
pip install maigret
npm install
node --check server.js   # Always run this before deploying
node server.js
```

## Architecture

```
LinkedIn URL + Email
       │
       ▼
 Username Extraction (3-4 candidates)
       │
       ▼
 Persona Classification → Site Tag Selection
       │
       ▼
 Maigret CLI Scan (--json ndjson --tags ...)
       │
       ▼
 Parse NDJSON → Filter Claimed accounts
       │
       ▼
 Structured JSON response
```

## Next: Phase 2 (Content Fetch) + Phase 3 (TDE Integration)

This API returns WHERE someone has accounts. Phase 2 adds WHAT they've said
(scraping recent content from confirmed profiles). Phase 3 pipes that content
through TDE for 9D atom tagging and pitch synthesis.
# DRiX-Ready-Leads-API
