# API error codes

Every error the API answers with uses one envelope (Phase 1 §10.1), `ErrorResponseSchema` in
`packages/shared/src/contracts/errors.ts`:

```json
{
  "error": {
    "code": "VALIDATION_FAILED",
    "message": "The request is not valid",
    "details": { "issues": [{ "path": ["body", "lines", 0, "qty"], "message": "Too small: expected number to be >0", "code": "too_small" }] },
    "requestId": "3f2c9d1e-6a0b-4c1e-9d55-2f1f0c8e7a10"
  }
}
```

- `code` is a stable code from this page. Clients branch on it.
- `message` is for people. Its wording may change at any time; never parse it.
- `details` is always an object. For `VALIDATION_FAILED` it holds `issues`; each `path` starts with the request
  part (`body`, `query` or `params`).
- `requestId` is also in the response header `X-Request-Id` and in every server log line for the request, so a
  support request can be traced. A client may send its own `X-Request-Id` (letters, digits, `.`, `_`, `-`, up to 64).

Codes are a contract: a code is never renamed or reused for another meaning, and each has exactly one HTTP status.
A new code is added to `ERROR_CODES` in `packages/shared` and to this page in the same pull request; a test fails if
the two differ.

## Codes

| Status | Code | Meaning |
|---|---|---|
| 400 | `VALIDATION_FAILED` | The request does not match its schema; see `details.issues`. |
| 400 | `MALFORMED_JSON` | The request body is not valid JSON. |
| 404 | `NOT_FOUND` | No such address, or no such record. |
| 409 | `ALREADY_SET_UP` | This installation already has its organization; setup runs once. |
| 413 | `PAYLOAD_TOO_LARGE` | The request body is larger than the API accepts (1 MB). |
| 500 | `INTERNAL_ERROR` | An unexpected error. The server log has the details under the `requestId`; the response never does. |
