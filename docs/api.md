# Using the API

Start at [`/api/v1/`](http://127.0.0.1:8080/api/v1/). Use the IDs returned by each request to explore a model and its recordings.

| Request | What you get |
| --- | --- |
| `iems?q=aria&measured=true` | Models with recordings |
| `iems/{id}` | Source names, measurements and consensus curves |
| `iems/{id}/similar` | Models with similar frequency responses |
| `measurements/{id}/points` | Frequency and sound pressure samples |
| `measurements/{id}/raw` | The original measurement file |

Brand and model searches return direct hits in `data` and spelling suggestions in `possible_matches`. The `similar` endpoint compares sound using measured curves.

See [OpenAPI](../internal/api/openapi.yaml) for filters, pagination and response formats.
