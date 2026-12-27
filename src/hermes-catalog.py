"""Read picker metadata from the installed Hermes without exporting config or credentials."""
import json
import sys

sys.path.insert(0, sys.argv[1])
try:
    import hermes_bootstrap  # managed installs resolve their dependencies here
except ModuleNotFoundError as exc:
    if exc.name != 'hermes_bootstrap':
        raise

import hermes_cli
from hermes_cli import models
from hermes_cli.provider_catalog import provider_catalog

try:
    cached = models._load_provider_models_cache()
except Exception:
    cached = {}

providers = {}
active = sys.argv[2] if len(sys.argv) > 2 else None
for row in provider_catalog():
    slug = row.slug
    ids = []
    if slug == active or slug in cached:
        try:
            # Let Hermes validate freshness and account eligibility, never trust raw cached IDs.
            ids = models.cached_provider_model_ids(slug, non_blocking=slug != active)
        except Exception:
            pass
    curated = models.static_catalog(slug)
    if slug == 'openrouter':
        curated = [mid for mid, _ in models.OPENROUTER_MODELS]
    elif slug == 'ai-gateway':
        curated = [mid for mid, _ in models.VERCEL_AI_GATEWAY_MODELS]
    providers[slug] = {
        'label': row.label,
        'models': list(dict.fromkeys(m for m in [*ids, *curated] if isinstance(m, str) and m)),
        'env': next(iter(row.api_key_env_vars), None) if row.auth_type == 'api_key' else None,
        'oauth': row.auth_type.startswith('oauth_'),
    }

# Only expose enumerated settings from supported sections. Never serialize arbitrary defaults.
fields = {}
try:
    from hermes_cli.web_server_config import _schema_with_dynamic_provider_options
    sections = {'agent', 'terminal', 'display', 'memory', 'tts', 'stt', 'browser', 'web',
                'logging', 'approvals', 'compression', 'checkpoints', 'voice', 'delegation'}
    for key, spec in _schema_with_dynamic_provider_options().items():
        options = spec.get('options')
        if (key.split('.')[0] in sections and spec.get('type') == 'select' and options
                and all(isinstance(option, str) for option in options)):
            fields[key] = list(dict.fromkeys(options))
except Exception:
    pass  # dashboard extras are optional on CLI-only installations

print(json.dumps({'version': getattr(hermes_cli, '__version__', ''),
                  'providers': providers, 'fields': fields}))
