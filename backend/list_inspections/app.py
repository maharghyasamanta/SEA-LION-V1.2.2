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
    table_name = os.environ["INSPECTIONS_TABLE"]
    table = dynamodb.Table(table_name)

    params = event.get("queryStringParameters") or {}
    infra_filter = str(params.get("infrastructureType") or "all").strip()
    source_filter = str(params.get("dataSource") or "all").strip()
    status_filter = str(params.get("status") or "all").strip()
    search = str(params.get("search") or "").strip().lower()

    res = table.query(
        IndexName="ByAllCreatedAt",
        KeyConditionExpression=Key("gsiPk").eq("ALL"),
        ScanIndexForward=False,
        Limit=50,
    )

    items = []
    for raw in res.get("Items", []):
        item = _clean_decimals(raw)
        item.pop("s3Key", None)
        item.pop("gsiPk", None)
        item.pop("expiresAt", None)
        item["source"] = "real-api"

        if infra_filter != "all" and item.get("infrastructureType") != infra_filter:
            continue
        if source_filter != "all" and item.get("dataSource") != source_filter:
            continue
        if status_filter != "all" and item.get("status") != status_filter:
            continue
        if search:
            hay = " ".join(
                str(item.get(k) or "")
                for k in ("id", "filename", "inspectionName", "locationLabel", "notes")
            ).lower()
            if search not in hay:
                continue

        items.append(item)

    return {
        "statusCode": 200,
        "headers": {
            "Content-Type": "application/json",
            "Cache-Control": "no-store",
        },
        "body": json.dumps({"items": items, "total": len(items)}),
    }
