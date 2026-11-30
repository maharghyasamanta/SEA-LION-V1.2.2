import json
import os
import re
import uuid
from datetime import datetime, timedelta, timezone

import boto3

MIN_BYTES = 128
MAX_BYTES = 12 * 1024 * 1024
ALLOWED_TYPES = {"image/jpeg": ".jpg", "image/png": ".png", "image/webp": ".webp"}
ASSET_ID_RE = re.compile(r"^[A-Za-z0-9._-]{1,64}$")
ALLOWED_INFRA = {
    "water-tank",
    "irrigation-canal",
    "dam-wall",
    "bridge-pier",
    "culvert",
    "other",
}
ALLOWED_SOURCES = {"real-upload", "demo-synthetic"}

s3 = boto3.client("s3")
dynamodb = boto3.resource("dynamodb")


def _clean_text(value: object, max_len: int) -> str:
    text = re.sub(r"[\r\n\t]+", " ", str(value or "")).strip()
    return text[:max_len]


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
    bucket_name = os.environ["INSPECTIONS_BUCKET"]
    table_name = os.environ["INSPECTIONS_TABLE"]

    try:
        body = json.loads(event.get("body") or "{}")
    except json.JSONDecodeError:
        return _json_response(400, {"error": "Invalid JSON request body."})

    # New PUT presign pipeline format: { asset_id, filename, content_type, content_length }
    if "content_type" in body or "asset_id" in body:
        asset_id = str(body.get("asset_id") or "DAM-SPILLWAY-01").strip()
        if not ASSET_ID_RE.match(asset_id):
            return _json_response(400, {"error": "asset_id must match ^[A-Za-z0-9._-]{1,64}$."})
        content_type = str(body.get("content_type") or "").strip()
        if content_type not in ALLOWED_TYPES:
            return _json_response(400, {"error": "content_type must be image/jpeg, image/png, or image/webp."})
        content_len = int(body.get("content_length") or 0)
        if content_len < MIN_BYTES or content_len > MAX_BYTES:
            return _json_response(400, {"error": f"content_length must be between {MIN_BYTES} and {MAX_BYTES}."})

        ext = ALLOWED_TYPES[content_type]
        key = f"raw/{asset_id}/{int(datetime.now(timezone.utc).timestamp())}_{uuid.uuid4().hex[:8]}{ext}"
        put_url = s3.generate_presigned_url(
            "put_object",
            Params={"Bucket": bucket_name, "Key": key, "ContentType": content_type},
            ExpiresIn=120,
        )
        return _json_response(
            200,
            {
                "upload_url": put_url,
                "uploadMethod": "PUT",
                "uploadUrl": put_url,
                "key": key,
                "expiresInSeconds": 120,
                "maxFileSizeBytes": MAX_BYTES,
            },
        )

    # Legacy POST presign format
    filename = _clean_text(body.get("filename"), 120)
    content_type = str(body.get("contentType") or "").strip()
    try:
        file_size = int(body.get("fileSizeBytes") or 0)
    except (TypeError, ValueError):
        file_size = 0

    if not filename:
        return _json_response(400, {"error": "filename is required."})
    if content_type not in ALLOWED_TYPES:
        return _json_response(400, {"error": "contentType must be image/jpeg, image/png, or image/webp."})
    if file_size < MIN_BYTES or file_size > MAX_BYTES:
        return _json_response(
            400,
            {"error": f"fileSizeBytes must be between {MIN_BYTES} and {MAX_BYTES}."},
        )

    inspection_name = _clean_text(body.get("inspectionName"), 100) or filename
    infra_type = str(body.get("infrastructureType") or "other").strip()
    if infra_type not in ALLOWED_INFRA:
        infra_type = "other"
    location_label = _clean_text(body.get("locationLabel"), 100) or "Unspecified Site"
    notes = _clean_text(body.get("notes"), 280)
    data_source = str(body.get("dataSource") or "real-upload").strip()
    if data_source not in ALLOWED_SOURCES:
        data_source = "real-upload"

    inspection_id = f"insp_{uuid.uuid4().hex[:12]}"
    ext = ALLOWED_TYPES[content_type]
    object_key = f"uploads/{inspection_id}/original{ext}"
    now = datetime.now(timezone.utc)
    now_iso = now.isoformat()
    expires_at = int((now + timedelta(days=30)).timestamp())

    table = dynamodb.Table(table_name)
    item = {
        "id": inspection_id,
        "inspection_id": inspection_id,
        "gsiPk": "ALL",
        "status": "PENDING",
        "filename": filename,
        "contentType": content_type,
        "fileSizeBytes": file_size,
        "inspectionName": inspection_name,
        "infrastructureType": infra_type,
        "locationLabel": location_label,
        "dataSource": data_source,
        "processingOrigin": "aws-lambda-cv",
        "s3Key": object_key,
        "createdAt": now_iso,
        "updatedAt": now_iso,
        "expiresAt": expires_at,
    }
    if notes:
        item["notes"] = notes

    table.put_item(Item=item)

    presigned = s3.generate_presigned_post(
        Bucket=bucket_name,
        Key=object_key,
        Fields={
            "Content-Type": content_type,
            "x-amz-meta-inspection-id": inspection_id,
            "success_action_status": "201",
        },
        Conditions=[
            {"Content-Type": content_type},
            {"x-amz-meta-inspection-id": inspection_id},
            {"success_action_status": "201"},
            ["content-length-range", MIN_BYTES, MAX_BYTES],
        ],
        ExpiresIn=60,
    )

    return _json_response(
        200,
        {
            "inspectionId": inspection_id,
            "uploadMethod": "POST",
            "uploadUrl": presigned["url"],
            "uploadFields": presigned["fields"],
            "expiresInSeconds": 60,
            "maxFileSizeBytes": MAX_BYTES,
        },
    )
