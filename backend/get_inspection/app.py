import json
import os
import re
from decimal import Decimal

import boto3

SAFE_ID_RE = re.compile(r"^insp_[a-zA-Z0-9_-]{4,64}$")

dynamodb = boto3.resource("dynamodb")
s3 = boto3.client("s3")


def _clean_decimals(val):
    if isinstance(val, Decimal):
        return int(val) if val % 1 == 0 else float(val)
    if isinstance(val, dict):
        return {k: _clean_decimals(v) for k, v in val.items()}
    if isinstance(val, list):
        return [_clean_decimals(v) for v in val]
    return val


def _json_response(status: int, payload: dict) -> dict:
    return {
        "statusCode": status,
        "headers": {
            "Content-Type": "application/json",
            "Cache-Control": "no-store",
        },
        "body": json.dumps(payload),
    }


def lambda_handler(event, context):
    table_name = os.environ["INSPECTIONS_TABLE"]
    bucket_name = os.environ["INSPECTIONS_BUCKET"]

    path_params = event.get("pathParameters") or {}
    inspection_id = str(path_params.get("id") or "").strip()
    if not SAFE_ID_RE.match(inspection_id):
        return _json_response(400, {"error": "Invalid inspection ID."})

    table = dynamodb.Table(table_name)
    res = table.get_item(Key={"id": inspection_id})
    item = res.get("Item")
    if not item:
        return _json_response(404, {"error": f"Inspection {inspection_id} not found."})

    cleaned = _clean_decimals(item)
    s3_key = cleaned.pop("s3Key", None) or cleaned.get("raw_image_key")
    ann_key = cleaned.get("annotated_image_key")
    cleaned.pop("gsiPk", None)
    cleaned.pop("expiresAt", None)
    cleaned["source"] = "real-api"

    if s3_key and cleaned.get("status") in ("COMPLETED", "REVIEW_REQUIRED"):
        presigned_raw = s3.generate_presigned_url(
            ClientMethod="get_object",
            Params={"Bucket": bucket_name, "Key": s3_key},
            ExpiresIn=300,
        )
        cleaned["imageUrl"] = presigned_raw
        cleaned["raw_image_url"] = presigned_raw

    if ann_key and cleaned.get("status") in ("COMPLETED", "REVIEW_REQUIRED"):
        cleaned["annotated_image_url"] = s3.generate_presigned_url(
            ClientMethod="get_object",
            Params={"Bucket": bucket_name, "Key": ann_key},
            ExpiresIn=300,
        )

    return _json_response(200, cleaned)
