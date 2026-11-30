import hmac
import os


def lambda_handler(event, context):
    expected_secret = os.environ.get("UPLOAD_ACCESS_SECRET", "").strip()
    # Fail closed if no access secret is configured in Lambda environment
    if not expected_secret:
        return {"isAuthorized": False}

    headers = event.get("headers") or {}
    auth_header = ""
    for key, value in headers.items():
        if str(key).lower() == "authorization":
            auth_header = str(value or "").strip()
            break

    if not auth_header.lower().startswith("bearer "):
        return {"isAuthorized": False}

    provided_token = auth_header[7:].strip()
    if not provided_token:
        return {"isAuthorized": False}

    is_valid = hmac.compare_digest(
        provided_token.encode("utf-8"),
        expected_secret.encode("utf-8"),
    )
    return {"isAuthorized": bool(is_valid)}
