import json
import os
from datetime import datetime, timezone


def lambda_handler(event, context):
    region = os.environ.get("AWS_REGION", "ap-south-1")
    stage = os.environ.get("APP_STAGE", "stage-2-screening")
    bucket = bool(os.environ.get("INSPECTIONS_BUCKET", "").strip())
    table = bool(os.environ.get("INSPECTIONS_TABLE", "").strip())
    auth_configured = os.environ.get("AUTH_CONFIGURED", "false").lower() == "true"

    body = {
        "ok": True,
        "service": "sea-lion-api",
        "stage": stage,
        "region": region,
        "mode": "aws",
        "timestamp": datetime.now(timezone.utc).isoformat(),
        "dependencies": {
            "s3Configured": bucket,
            "dynamoConfigured": table,
            "authConfigured": auth_configured,
        },
    }
    return {
        "statusCode": 200,
        "headers": {
            "Content-Type": "application/json",
            "Cache-Control": "no-store",
        },
        "body": json.dumps(body),
    }
