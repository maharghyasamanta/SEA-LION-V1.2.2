import json
import os
from decimal import Decimal

import boto3
from boto3.dynamodb.conditions import Key

dynamodb = boto3.resource("dynamodb")


def _clean_decimals(val):
    if isinstance(val, Decimal):
        return int(val) if val % 1 == 0 else float(val)
    if isinstance(val, dict):
        return {k: _clean_decimals(v) for k, v in val.items()}
    if isinstance(val, list):
        return [_clean_decimals(v) for v in val]
    return val


def lambda_handler(event, context):
    table = dynamodb.Table(os.environ["TELEMETRY_TABLE"])
    res = table.query(
        KeyConditionExpression=Key("pk").eq("LATEST"),
        ScanIndexForward=False,
        Limit=20,
    )
    items = []
    for raw in res.get("Items", []):
        cleaned = _clean_decimals(raw)
        cleaned.pop("pk", None)
        cleaned.pop("expiresAt", None)
        items.append(cleaned)

    latest = items[0] if items else None
    return {
        "statusCode": 200,
        "headers": {"Content-Type": "application/json", "Cache-Control": "no-store"},
        "body": json.dumps({"latest": latest, "packets": items}),
    }
