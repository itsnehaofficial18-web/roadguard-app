
import os
import json
import uuid
import base64
import hashlib
import hmac
import time
from datetime import datetime, timezone
from typing import Optional
from pathlib import Path
from fastapi.staticfiles import StaticFiles

from fastapi import Depends
from fastapi.security import HTTPBearer, HTTPAuthorizationCredentials
import joblib
import pandas as pd
import mysql.connector

from dotenv import load_dotenv
from fastapi import (
    FastAPI,
    HTTPException,
    UploadFile,
    File,
    Form
)
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel

from feature_config import FEATURES


# ==========================================
# 1. ENVIRONMENT VARIABLES
# ==========================================

load_dotenv()

app = FastAPI(title="RoadGuard Injury Prediction API")
STAKEHOLDER_DIR = Path(__file__).parent / "stakeholder"

app.mount(
    "/stakeholder",
    StaticFiles(directory=str(STAKEHOLDER_DIR), html=True),
    name="stakeholder"
)
from fastapi.responses import RedirectResponse

@app.get("/login.html")
def login_redirect():
    return RedirectResponse(url="/stakeholder/login.html")

# ==========================================
# 2. CORS CONFIGURATION
# ==========================================

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"]
)


# ==========================================
# 3. PHOTO UPLOAD SETTINGS
# ==========================================

UPLOAD_DIR = os.path.join("uploads", "completions")
os.makedirs(UPLOAD_DIR, exist_ok=True)

ALLOWED_IMAGE_TYPES = {
    "image/jpeg": ".jpg",
    "image/png": ".png",
    "image/webp": ".webp"
}

MAX_FILE_SIZE = 5 * 1024 * 1024


# ==========================================
# 4. LOAD ML MODEL
# ==========================================

MODEL_PATH = "injury_model.pkl"

model = None

if os.path.exists(MODEL_PATH):
    model = joblib.load(MODEL_PATH)
    print("ML model loaded successfully!")
else:
    print("WARNING: injury_model.pkl not found.")


# ==========================================
# 5. MYSQL CONNECTION
# ==========================================

def get_db_connection():
    try:
        connection = mysql.connector.connect(
            host=os.getenv("MYSQL_HOST", "localhost"),
            port=int(os.getenv("MYSQL_PORT", "3306")),
            user=os.getenv("MYSQL_USER", "root"),
            password=os.getenv("MYSQL_PASSWORD", "Suchi@1234"),
            database=os.getenv(
                "MYSQL_DATABASE",
                "roadguard_injury_db"
            )
        )

        return connection

    except mysql.connector.Error as exc:
        print("MySQL connection error:", exc)

        raise HTTPException(
            status_code=503,
            detail="MySQL database is unavailable. Check your .env settings."
        )


def json_value(value):

    if isinstance(value, str):
        try:
            return json.loads(value)
        except (ValueError, TypeError):
            return value

    return value


def serialize_row(row):

    if isinstance(row, list):
        return [serialize_row(item) for item in row]

    if isinstance(row, dict):
        result = {}

        for key, value in row.items():

            if isinstance(value, datetime):
                result[key] = value.isoformat()

            elif key in ("inputs", "probabilities"):
                result[key] = json_value(value)

            else:
                result[key] = value

        return result

    return row


def execute_query(query, params=None, fetch=False):

    connection = get_db_connection()
    cursor = None

    try:
        cursor = connection.cursor(dictionary=True)
        cursor.execute(query, params or ())

        if fetch:
            return cursor.fetchall()

        connection.commit()
        return cursor.lastrowid

    except mysql.connector.Error as exc:
        connection.rollback()
        print("MySQL query error:", exc)

        raise HTTPException(
            status_code=500,
            detail="A database operation failed."
        )

    finally:
        if cursor:
            cursor.close()

        connection.close()
# ==========================================
# 6. COMMON HELPERS
# ==========================================

def current_time():
    return datetime.now(timezone.utc).replace(tzinfo=None)


def get_task_id(task_id):

    try:
        return int(task_id)

    except (ValueError, TypeError):
        raise HTTPException(
            status_code=400,
            detail="Invalid task ID."
        )

def get_task_history(cursor, task_id):

    cursor.execute(
        """
        SELECT
            old_status,
            new_status,
            notes,
            changed_by,
            created_at
        FROM task_status_history
        WHERE task_id = %s
        ORDER BY created_at ASC, id ASC
        """,
        (task_id,)
    )

    return serialize_row(cursor.fetchall())

# ==========================================
# ROADGUARD LOGIN SECURITY
# ==========================================

AUTH_SECRET = os.getenv("ROADGUARD_SECRET_KEY", "")

security_scheme = HTTPBearer(auto_error=False)


def hash_password(password: str) -> str:
    salt = os.urandom(16)

    password_hash = hashlib.pbkdf2_hmac(
        "sha256",
        password.encode("utf-8"),
        salt,
        310000
    )

    return (
        "pbkdf2_sha256$310000$"
        + base64.urlsafe_b64encode(salt).decode()
        + "$"
        + base64.urlsafe_b64encode(password_hash).decode()
    )


def verify_password(password: str, stored_hash: str) -> bool:
    try:
        algorithm, iterations, salt_text, hash_text = stored_hash.split("$")

        if algorithm != "pbkdf2_sha256":
            return False

        salt = base64.urlsafe_b64decode(salt_text.encode())
        expected_hash = base64.urlsafe_b64decode(hash_text.encode())

        actual_hash = hashlib.pbkdf2_hmac(
            "sha256",
            password.encode("utf-8"),
            salt,
            int(iterations)
        )

        return hmac.compare_digest(actual_hash, expected_hash)

    except Exception:
        return False


def create_access_token(user_id: str, role: str) -> str:
    if not AUTH_SECRET:
        raise HTTPException(
            status_code=500,
            detail="ROADGUARD_SECRET_KEY is missing in .env"
        )

    payload = {
        "user_id": user_id,
        "role": role,
        "exp": int(time.time()) + 8 * 60 * 60
    }

    payload_text = base64.urlsafe_b64encode(
        json.dumps(payload).encode()
    ).decode().rstrip("=")

    signature = hmac.new(
        AUTH_SECRET.encode(),
        payload_text.encode(),
        hashlib.sha256
    ).digest()

    signature_text = base64.urlsafe_b64encode(
        signature
    ).decode().rstrip("=")

    return payload_text + "." + signature_text


def get_current_user(
    credentials: Optional[HTTPAuthorizationCredentials] = Depends(
        security_scheme
    )
):
    if not credentials:
        raise HTTPException(
            status_code=401,
            detail="Please login first."
        )

    token = credentials.credentials

    try:
        payload_text, signature_text = token.split(".")

        expected_signature = hmac.new(
            AUTH_SECRET.encode(),
            payload_text.encode(),
            hashlib.sha256
        ).digest()

        supplied_signature = base64.urlsafe_b64decode(
            signature_text + "=" * (-len(signature_text) % 4)
        )

        if not AUTH_SECRET or not hmac.compare_digest(
            expected_signature,
            supplied_signature
        ):
            raise ValueError("Invalid token")

        payload = json.loads(
            base64.urlsafe_b64decode(
                payload_text + "=" * (-len(payload_text) % 4)
            )
        )

        if payload["exp"] < int(time.time()):
            raise ValueError("Token expired")

        connection = get_db_connection()
        cursor = connection.cursor(dictionary=True)

        try:
            cursor.execute(
                """
                SELECT user_id, role, is_active
                FROM roadguard_users
                WHERE user_id = %s
                """,
                (payload["user_id"],)
            )

            user = cursor.fetchone()

        finally:
            cursor.close()
            connection.close()

        if (
            not user
            or not user["is_active"]
            or user["role"] != payload["role"]
        ):
            raise ValueError("Account is invalid or inactive")

        return user

    except HTTPException:
        raise

    except Exception:
        raise HTTPException(
            status_code=401,
            detail="Invalid or expired login. Please login again."
        )


def require_inspector(current_user=Depends(get_current_user)):
    if current_user["role"] != "inspector":
        raise HTTPException(
            status_code=403,
            detail="Inspector access only."
        )

    return current_user


def require_ghmc_admin(current_user=Depends(get_current_user)):
    if current_user["role"] != "ghmc_admin":
        raise HTTPException(
            status_code=403,
            detail="GHMC Admin access only."
        )

    return current_user


class LoginInput(BaseModel):
    user_id: str
    password: str


@app.post("/api/login")
def login(data: LoginInput):

    user_id = data.user_id.strip().upper()

    connection = get_db_connection()
    cursor = connection.cursor(dictionary=True)

    try:
        cursor.execute(
            """
            SELECT user_id, password_hash, role, is_active
            FROM roadguard_users
            WHERE user_id = %s
            """,
            (user_id,)
        )

        user = cursor.fetchone()

    finally:
        cursor.close()
        connection.close()

    if (
        not user
        or not user["is_active"]
        or not verify_password(data.password, user["password_hash"])
    ):
        raise HTTPException(
            status_code=401,
            detail="Invalid ID or password."
        )

    token = create_access_token(
        user["user_id"],
        user["role"]
    )

    return {
        "message": "Login successful!",
        "access_token": token,
        "token_type": "bearer",
        "user_id": user["user_id"],
        "role": user["role"],
        "redirect": (
            "/stakeholder/inspector.html"
            if user["role"] == "inspector"
            else "/stakeholder/ghmc.html"
        )
    }


@app.get("/api/me")
def get_logged_in_user(current_user=Depends(get_current_user)):
    return {
        "user_id": current_user["user_id"],
        "role": current_user["role"]
    }


# ==========================================
# 7. AUTOMATIC MULTI-DEPARTMENT ASSIGNMENT
# ==========================================

DEPARTMENTS = {
    "road": "Road Maintenance & Repair",
    "electricity": "Electrical Department",
    "drainage": "Drainage Department"
}


def normalize_text(value):

    text = str(value or "").lower()

    for character in ["-", "_", "/", ",", ".", ":", ";"]:
        text = text.replace(character, " ")

    return " ".join(text.split())


def contains_keyword(text, keywords):

    return any(
        keyword in text
        for keyword in keywords
    )


def assign_departments(data):

    issue = normalize_text(data.issue_type)
    road = normalize_text(data.road_condition)
    lighting = normalize_text(data.lighting_condition)
    notes = normalize_text(data.notes)
    action = normalize_text(data.action_taken)

    maintenance_text = " ".join([
        issue,
        notes,
        action
    ])

    tasks = []

    # ======================================
    # 1. ROAD MAINTENANCE
    # ======================================

    road_keywords = [
        "pothole",
        "potholes",
        "damaged road",
        "road damage",
        "road crack",
        "road cracks",
        "cracked road",
        "uneven road",
        "broken road",
        "road surface damage",
        "damaged road surface",
        "poor road surface",
        "road repair",
        "road subsidence",
        "road erosion",
        "road collapse",
        "damaged footpath",
        "broken footpath",
        "footpath damage",
        "road obstruction",
        "unsafe junction",
        "dangerous junction",
        "damaged speed breaker",
        "broken speed breaker",
        "missing speed breaker",
        "damaged divider",
        "broken divider",
        "road maintenance"
    ]

    road_condition_keywords = [
        "damaged",
        "poor",
        "uneven",
        "broken",
        "cracked",
        "pothole",
        "deteriorated",
        "bad"
    ]

    road_match = (
        contains_keyword(issue, road_keywords)
        or contains_keyword(road, road_condition_keywords)
    )

    if road_match:

        if contains_keyword(
            maintenance_text + " " + road,
            ["pothole", "potholes"]
        ):
            road_issue = (
                "Potholes - Repair damaged road surface"
            )

        elif "footpath" in maintenance_text:
            road_issue = (
                "Damaged footpath - Repair footpath"
            )

        else:
            road_issue = "Damaged road surface"

        tasks.append({
            "key": "road",
            "issue": road_issue
        })

    # ======================================
    # 2. ELECTRICAL DEPARTMENT
    # ======================================

    electricity_keywords = [
        "non functional lights",
        "non functional light",
        "nonfunctional lights",
        "nonfunctional light",
        "non working lights",
        "non working light",
        "not working lights",
        "not working light",
        "insufficient lighting",
        "insufficient light",
        "inadequate lighting",
        "inadequate light",
        "inadequate street lighting",
        "poor lighting",
        "poor street lighting",
        "low lighting",
        "low light",
        "no street lighting",
        "no streetlight",
        "no street light",
        "streetlight not working",
        "street light not working",
        "streetlights not working",
        "street lights not working",
        "streetlight damaged",
        "street light damaged",
        "streetlight broken",
        "street light broken",
        "streetlight not functioning",
        "street light not functioning",
        "street lighting failure",
        "street lighting problem",
        "street lighting issue",
        "no lighting",
        "no lights",
        "no illumination",
        "dark road",
        "dark street",
        "not illuminated",
        "faulty streetlight",
        "faulty light",
        "damaged light",
        "broken light",
        "electric pole",
        "exposed wire",
        "hanging wire",
        "electrical hazard",
        "electrical fault",
        "power failure",
        "power outage",
        "short circuit",
        "electricity problem",
        "electrical problem"
    ]

    lighting_condition_keywords = [
        "non functional lights",
        "non functional light",
        "nonfunctional lights",
        "nonfunctional light",
        "non working lights",
        "non working light",
        "not working lights",
        "not working light",
        "insufficient lighting",
        "insufficient light",
        "inadequate lighting",
        "inadequate light",
        "inadequate street lighting",
        "poor lighting",
        "poor street lighting",
        "low lighting",
        "low light",
        "no street lighting",
        "no streetlight",
        "no street light",
        "no lighting",
        "no lights",
        "no illumination",
        "dark",
        "not illuminated",
        "not functioning",
        "not working",
        "damaged",
        "broken",
        "faulty",
        "unlit",
        "insufficient",
        "inadequate",
        "streetlight",
        "street light"
    ]

    electricity_match = (
        contains_keyword(
            lighting,
            lighting_condition_keywords
        )
        or contains_keyword(issue, electricity_keywords)
        or contains_keyword(notes, electricity_keywords)
        or contains_keyword(action, electricity_keywords)
    )

    if electricity_match:

        if contains_keyword(lighting, [
            "no street lighting",
            "no streetlight",
            "no street light",
            "no lighting",
            "no lights",
            "no illumination",
            "dark",
            "unlit",
            "insufficient",
            "inadequate",
            "poor lighting",
            "low lighting"
        ]):

            electrical_issue = (
                "Insufficient or no street lighting - "
                "Install or restore street lights"
            )

        elif contains_keyword(lighting, [
            "non functional",
            "nonfunctional",
            "not working",
            "not functioning",
            "damaged",
            "broken",
            "faulty"
        ]):

            electrical_issue = (
                "Non-functional street lights - "
                "Repair or replace street lights"
            )

        elif contains_keyword(issue, electricity_keywords):

            electrical_issue = (
                "Street lighting or electrical issue - "
                "Inspect and repair"
            )

        else:

            electrical_issue = (
                "Electrical fault - "
                "Inspect and repair electrical equipment"
            )

        tasks.append({
            "key": "electricity",
            "issue": electrical_issue
        })

    # ======================================
    # 3. DRAINAGE DEPARTMENT
    # ======================================

    drainage_keywords = [
        "waterlogging",
        "water logging",
        "waterlogged",
        "water logged",
        "stagnant water",
        "standing water",
        "blocked drain",
        "drain blockage",
        "drain blocked",
        "drain overflow",
        "overflowing drain",
        "drainage problem",
        "drainage issue",
        "drainage blockage",
        "sewage",
        "sewer blockage",
        "sewer overflow",
        "open manhole",
        "missing manhole cover",
        "broken manhole cover",
        "flooding",
        "flooded road",
        "culvert blockage",
        "water accumulation"
    ]

    drainage_match = (
        contains_keyword(issue, drainage_keywords)
        or contains_keyword(notes, drainage_keywords)
        or contains_keyword(action, drainage_keywords)
    )

    if drainage_match:

        if contains_keyword(maintenance_text, [
            "waterlogging",
            "water logging",
            "waterlogged",
            "water logged",
            "stagnant water",
            "standing water",
            "flooding",
            "flooded road",
            "water accumulation"
        ]):

            drainage_issue = (
                "Waterlogging - Remove accumulated water"
            )

        else:

            drainage_issue = (
                "Blocked drainage - Clear blocked drains"
            )

        tasks.append({
            "key": "drainage",
            "issue": drainage_issue
        })

    # ======================================
    # 4. MANUAL REVIEW
    # ======================================

    if not tasks:

        tasks.append({
            "key": "unassigned",
            "issue": data.issue_type
        })

    return tasks


# ==========================================
# 8. INPUT MODELS
# ==========================================

class PredictionInput(BaseModel):

    Type_of_vehicle: str
    Area_accident_occured: str
    Types_of_Junction: str
    Road_surface_type: str
    Road_surface_conditions: str
    Light_conditions: str
    Weather_conditions: str

    Time: Optional[str] = None
    Day_of_week: Optional[str] = None
    Age_band_of_driver: Optional[str] = None
    Sex_of_driver: Optional[str] = None
    Driving_experience: Optional[str] = None


class InspectionInput(BaseModel):

    inspector_name: Optional[str] = None

    location: str
    road_condition: str
    lighting_condition: str
    weather_condition: str
    issue_type: str
    severity: str

    action_taken: str = ""
    notes: str = ""


class InspectionVerification(BaseModel):

    verified: bool
    notes: str = ""


@app.on_event("startup")
def startup_check():

    try:
        connection = get_db_connection()

        if connection.is_connected():
            print("MySQL connected successfully!")

        connection.close()

    except Exception as exc:
        print("MySQL connection failed:", exc)

# ==========================================
# 9. HEALTH CHECK
# ==========================================

@app.get("/api/health")
def health():

    mysql_connected = False

    try:
        connection = get_db_connection()
        mysql_connected = connection.is_connected()
        connection.close()

    except Exception:
        mysql_connected = False

    return {
        "status": "ok",
        "model_loaded": model is not None,
        "mysql_connected": mysql_connected,
        "department_tasks_connected": mysql_connected
    }


# ==========================================
# 10. INJURY PREDICTION
# ==========================================

@app.post("/api/predict")
def predict(data: PredictionInput):

    if model is None:
        raise HTTPException(
            status_code=503,
            detail="Model not found. Run train_model.py first."
        )

    input_data = data.model_dump()

    optional_fields = [
        "Time",
        "Day_of_week",
        "Age_band_of_driver",
        "Sex_of_driver",
        "Driving_experience"
    ]

    for field in optional_fields:

        value = input_data.get(field)

        if value is None or str(value).strip() == "":
            input_data[field] = None

    model_data = input_data.copy()

    for field in optional_fields:

        if model_data[field] is None:
            model_data[field] = float("nan")

    try:
        row = pd.DataFrame(
            [[model_data[col] for col in FEATURES]],
            columns=FEATURES
        )

        prediction = str(model.predict(row)[0])

        probabilities = {}

        if hasattr(model, "predict_proba"):

            probabilities = {
                str(label): round(float(value), 4)
                for label, value in zip(
                    model.classes_,
                    model.predict_proba(row)[0]
                )
            }

    except Exception as exc:

        raise HTTPException(
            status_code=500,
            detail=f"Prediction failed: {str(exc)}"
        )

    execute_query(
        """
        INSERT INTO predictions
            (inputs, prediction, probabilities)
        VALUES (%s, %s, %s)
        """,
        (
            json.dumps(input_data),
            prediction,
            json.dumps(probabilities)
        )
    )

    return {
        "prediction": prediction,
        "probabilities": probabilities,
        "saved_to_mysql": True
    }


# ==========================================
# 11. GET RECENT PREDICTIONS
# ==========================================

@app.get("/api/predictions")
def get_predictions(limit: int = 50):

    limit = max(1, min(limit, 200))

    records = execute_query(
        f"""
        SELECT id, inputs, prediction, probabilities, created_at
        FROM predictions
        ORDER BY created_at DESC, id DESC
        LIMIT {limit}
        """,
        fetch=True
    )

    return {
        "records": serialize_row(records)
    }


# ==========================================
# 12. CREATE ROAD INSPECTION + TASKS
# ==========================================

@app.post("/api/inspections")
def create_inspection(
    data: InspectionInput,
    current_user=Depends(require_inspector)
):

    inspector_name = (
        data.inspector_name.strip()
        if data.inspector_name and data.inspector_name.strip()
        else None
    )

    connection = get_db_connection()
    cursor = connection.cursor(dictionary=True)

    try:
        now = current_time()

        cursor.execute(
            """
            INSERT INTO inspections (
                inspector_id,
                inspector_name,
                location,
                issue_type,
                severity,
                road_condition,
                lighting_condition,
                weather_condition,
                action_taken,
                inspection_notes
            )
            VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
            """,
            (
                current_user["user_id"],
                inspector_name,
                data.location,
                data.issue_type,
                data.severity,
                data.road_condition,
                data.lighting_condition,
                data.weather_condition,
                data.action_taken,
                data.notes
            )
        )

        inspection_id = cursor.lastrowid

        department_tasks = assign_departments(data)

        task_ids = []

        for task_info in department_tasks:

            department_key = task_info["key"]
            department_issue = task_info["issue"]

            department_name = DEPARTMENTS.get(
                department_key,
                "GHMC Manual Review"
            )

            cursor.execute(
                """
                INSERT INTO department_tasks (
                    inspection_id,
                    department,
                    department_name,
                    location,
                    issue_type,
                    severity,
                    road_condition,
                    lighting_condition,
                    weather_condition,
                    status,
                    progress,
                    rejection_reason,
                    completion_photo,
                    department_notes,
                    verification_notes,
                    inspector_name,
                    action_taken,
                    inspection_notes,
                    created_at,
                    updated_at
                )
                VALUES (
                    %s, %s, %s, %s, %s, %s, %s, %s, %s,
                    'Pending', 0, '', '', '', '',
                    %s, %s, %s, %s, %s
                )
                """,
                (
                    inspection_id,
                    department_key,
                    department_name,
                    data.location,
                    department_issue,
                    data.severity,
                    data.road_condition,
                    data.lighting_condition,
                    data.weather_condition,
                    inspector_name,
                    data.action_taken,
                    data.notes,
                    now,
                    now
                )
            )

            task_id = cursor.lastrowid
            task_ids.append(task_id)

            cursor.execute(
                """
                INSERT INTO task_status_history (
                    task_id,
                    old_status,
                    new_status,
                    notes,
                    changed_by
                )
                VALUES (%s, %s, %s, %s, %s)
                """,
                (
                    task_id,
                    None,
                    "Pending",
                    "Assigned to "
                    + department_name
                    + ": "
                    + department_issue,
                    inspector_name or "Inspector"
                )
            )

        connection.commit()

    except mysql.connector.Error as exc:

        connection.rollback()
        print("Inspection save error:", exc)

        raise HTTPException(
            status_code=500,
            detail="Could not save inspection and department tasks."
        )

    finally:
        cursor.close()
        connection.close()

    assigned_departments = [
        {
            "key": task["key"],
            "name": DEPARTMENTS.get(
                task["key"],
                "GHMC Manual Review"
            ),
            "issue": task["issue"]
        }
        for task in department_tasks
    ]

    return {
        "message": "Inspection saved successfully!",
        "inspection_id": inspection_id,
        "task_id": task_ids[0] if task_ids else None,
        "task_ids": task_ids,
        "departments": assigned_departments,
        "tasks_created": len(task_ids),
        "saved_to_mysql": True
    }


# ==========================================
# 13. GET RECENT INSPECTIONS
# ==========================================

@app.get("/api/inspections")
def get_inspections(
    limit: int = 100,
    current_user=Depends(get_current_user)
):
    limit = max(1, min(limit, 200))

    if current_user["role"] == "inspector":
        records = execute_query(
            f"""
            SELECT *
            FROM inspections
            WHERE inspector_id = %s
            ORDER BY created_at DESC, id DESC
            LIMIT {limit}
            """,
            (current_user["user_id"],),
            fetch=True
        )
    elif current_user["role"] == "ghmc_admin":
        records = execute_query(
            f"""
            SELECT *
            FROM inspections
            ORDER BY created_at DESC, id DESC
            LIMIT {limit}
            """,
            fetch=True
        )
    else:
        raise HTTPException(status_code=403, detail="Access denied.")

    return {"records": serialize_row(records)}


# ==========================================
# INSPECTOR: GET ONLY THIS INSPECTOR'S TASKS
# ==========================================

@app.get("/api/inspector/tasks")
def get_inspector_tasks(
    limit: int = 200,
    current_user=Depends(require_inspector)
):
    limit = max(1, min(limit, 500))

    connection = get_db_connection()
    cursor = connection.cursor(dictionary=True)

    try:
        cursor.execute(
            f"""
            SELECT dt.*
            FROM department_tasks dt
            INNER JOIN inspections i ON i.id = dt.inspection_id
            WHERE i.inspector_id = %s
            ORDER BY dt.created_at DESC, dt.id DESC
            LIMIT {limit}
            """,
            (current_user["user_id"],)
        )

        records = cursor.fetchall()

        for task in records:
            task["status_history"] = get_task_history(cursor, task["id"])

        return {
            "records": serialize_row(records),
            "total": len(records)
        }

    finally:
        cursor.close()
        connection.close()


# ==========================================
# 14. GET DEPARTMENT TASKS
# ==========================================

@app.get("/api/tasks")
def get_tasks(
    department: Optional[str] = None,
    status: Optional[str] = None,
    limit: int = 200
):

    allowed_departments = [
        "road",
        "electricity",
        "drainage",
        "unassigned"
    ]

    if department:
        department = department.lower().strip()

        if department not in allowed_departments:

            raise HTTPException(
                status_code=400,
                detail="Invalid department."
            )

    limit = max(1, min(limit, 500))

    conditions = []
    params = []

    if department:
        conditions.append("department = %s")
        params.append(department)

    if status:
        conditions.append("status = %s")
        params.append(status)

    where_clause = (
        "WHERE " + " AND ".join(conditions)
        if conditions else ""
    )

    connection = get_db_connection()
    cursor = connection.cursor(dictionary=True)

    try:
        cursor.execute(
            f"""
            SELECT *
            FROM department_tasks
            {where_clause}
            ORDER BY created_at DESC, id DESC
            LIMIT {limit}
            """,
            tuple(params)
        )

        records = cursor.fetchall()

        for task in records:

            task["status_history"] = get_task_history(
                cursor,
                task["id"]
            )

        return {
            "records": serialize_row(records),
            "total": len(records)
        }

    finally:
        cursor.close()
        connection.close()


# ==========================================
# 15. UPDATE DEPARTMENT TASK WITH PHOTO
# ==========================================

@app.patch("/api/tasks/{task_id}/status")
def update_task_status(
    task_id: str,
    status: str = Form(...),
    progress: Optional[int] = Form(None),
    rejection_reason: str = Form(""),
    notes: str = Form(""),
    completion_photo: Optional[UploadFile] = File(None)
):
    task_id_int = get_task_id(task_id)

    connection = get_db_connection()
    cursor = connection.cursor(dictionary=True)

    try:
        cursor.execute(
            "SELECT * FROM department_tasks WHERE id = %s",
            (task_id_int,)
        )

        task = cursor.fetchone()

        if task is None:
            raise HTTPException(status_code=404, detail="Task not found.")

        old_status = task["status"]

        if old_status == "Completed":
            raise HTTPException(
                status_code=400,
                detail="Task is awaiting inspector verification."
            )

        if old_status == "Verified":
            raise HTTPException(
                status_code=400,
                detail="This task has already been verified."
            )

        current_progress = (
            progress if progress is not None
            else int(task["progress"] or 0)
        )

        if not 0 <= current_progress <= 100:
            raise HTTPException(
                status_code=400,
                detail="Progress must be between 0 and 100."
            )

        rejection_reason = rejection_reason.strip()
        notes = notes.strip()

        # STEP 1: Pending / Reopened / Rejected tasks
        # Department must Accept or Reject first.
        if old_status in ["Pending", "Reopened", "Rejected"]:

            if status not in ["Accepted", "Rejected"]:
                raise HTTPException(
                    status_code=400,
                    detail="First accept or reject the task."
                )

            if status == "Rejected":
                if not rejection_reason:
                    raise HTTPException(
                        status_code=400,
                        detail="Please provide a rejection reason."
                    )

                new_status = "Rejected"
                current_progress = 0

            else:
                new_status = "Accepted"
                current_progress = 0
                rejection_reason = ""

        # STEP 2: Accepted / In Progress tasks
        # Status is automatically decided by progress.
        elif old_status in ["Accepted", "In Progress"]:

            if status not in ["Accepted", "In Progress", "Completed"]:
                raise HTTPException(
                    status_code=400,
                    detail="Invalid status for work progress."
                )

            if current_progress == 100:
                new_status = "Completed"

            elif current_progress > 0:
                new_status = "In Progress"

            elif old_status == "In Progress":
                new_status = "In Progress"

            else:
                new_status = "Accepted"

            if status != new_status:
                raise HTTPException(
                    status_code=400,
                    detail=f"Status must automatically be {new_status}."
                )

            rejection_reason = ""

        else:
            raise HTTPException(
                status_code=400,
                detail=f"Cannot update task from {old_status}."
            )

        photo_path = task["completion_photo"] or ""

        # STEP 3: Completion requires a newly uploaded photo.
        if new_status == "Completed":

            if current_progress != 100:
                raise HTTPException(
                    status_code=400,
                    detail="Progress must be 100% before completion."
                )

            if completion_photo is None:
                raise HTTPException(
                    status_code=400,
                    detail="Please upload a completion photo."
                )

            if completion_photo.content_type not in ALLOWED_IMAGE_TYPES:
                raise HTTPException(
                    status_code=400,
                    detail="Only JPG, PNG and WEBP images are allowed."
                )

            file_content = completion_photo.file.read()

            if not file_content:
                raise HTTPException(
                    status_code=400,
                    detail="Uploaded image is empty."
                )

            if len(file_content) > MAX_FILE_SIZE:
                raise HTTPException(
                    status_code=400,
                    detail="Image size must not exceed 5 MB."
                )

            extension = ALLOWED_IMAGE_TYPES[
                completion_photo.content_type
            ]

            filename = uuid.uuid4().hex + extension
            file_path = os.path.join(UPLOAD_DIR, filename)

            with open(file_path, "wb") as file:
                file.write(file_content)

            photo_path = "/uploads/completions/" + filename
            current_progress = 100

        elif completion_photo is not None:
            raise HTTPException(
                status_code=400,
                detail="Completion photo can only be uploaded at 100% progress."
            )

        now = current_time()

        cursor.execute(
            """
            UPDATE department_tasks
            SET
                status = %s,
                progress = %s,
                rejection_reason = %s,
                completion_photo = %s,
                department_notes = %s,
                updated_at = %s
            WHERE id = %s
            """,
            (
                new_status,
                current_progress,
                rejection_reason,
                photo_path,
                notes,
                now,
                task_id_int
            )
        )

        cursor.execute(
            """
            INSERT INTO task_status_history (
                task_id,
                old_status,
                new_status,
                notes,
                changed_by
            )
            VALUES (%s, %s, %s, %s, %s)
            """,
            (
                task_id_int,
                old_status,
                new_status,
                notes or rejection_reason,
                task["department_name"]
            )
        )

        connection.commit()

    except HTTPException:
        connection.rollback()
        raise

    except mysql.connector.Error as exc:
        connection.rollback()
        print("Task update error:", exc)

        raise HTTPException(
            status_code=500,
            detail="Could not update department task."
        )

    finally:
        cursor.close()
        connection.close()

    return {
        "message": "Department task updated successfully!",
        "task_id": task_id_int,
        "old_status": old_status,
        "status": new_status,
        "progress": current_progress,
        "completion_photo": photo_path
    }
# ==========================================
# 16. INSPECTOR VERIFIES COMPLETED TASK
# ==========================================

@app.post("/api/tasks/{task_id}/verify")
def verify_task(
    task_id: str,
    data: InspectionVerification,
    current_user=Depends(require_inspector)
):

    task_id_int = get_task_id(task_id)

    connection = get_db_connection()
    cursor = connection.cursor(dictionary=True)

    try:
        cursor.execute(
            """
            SELECT dt.*
            FROM department_tasks dt
            INNER JOIN inspections i ON i.id = dt.inspection_id
            WHERE dt.id = %s AND i.inspector_id = %s
            """,
            (task_id_int, current_user["user_id"])
        )

        task = cursor.fetchone()

        if task is None:
            raise HTTPException(
                status_code=404,
                detail="Task not found for this inspector."
            )

        if task["status"] != "Completed":

            raise HTTPException(
                status_code=400,
                detail="Only completed tasks can be verified."
            )

        if not data.verified and not data.notes.strip():

            raise HTTPException(
                status_code=400,
                detail="Please provide a reason for reopening the task."
            )

        old_status = task["status"]

        if data.verified:

            new_status = "Verified"
            message = "Inspection work verified successfully."
            new_progress = 100

        else:

            new_status = "Reopened"
            message = (
                "Task reopened. Department must fix the issue again."
            )
            new_progress = 0

        now = current_time()

        cursor.execute(
            """
            UPDATE department_tasks
            SET
                status = %s,
                verification_notes = %s,
                progress = %s,
                updated_at = %s
            WHERE id = %s
            """,
            (
                new_status,
                data.notes,
                new_progress,
                now,
                task_id_int
            )
        )

        cursor.execute(
            """
            INSERT INTO task_status_history (
                task_id,
                old_status,
                new_status,
                notes,
                changed_by
            )
            VALUES (%s, %s, %s, %s, %s)
            """,
            (
                task_id_int,
                old_status,
                new_status,
                data.notes,
                current_user["user_id"]
            )
        )

        connection.commit()

    except HTTPException:
        connection.rollback()
        raise

    except mysql.connector.Error as exc:

        connection.rollback()
        print("Task verification error:", exc)

        raise HTTPException(
            status_code=500,
            detail="Could not verify department task."
        )

    finally:
        cursor.close()
        connection.close()

    return {
        "message": message,
        "task_id": task_id_int,
        "status": new_status
    }


# ==========================================
# 17. GHMC ADMIN DASHBOARD SUMMARY
# ==========================================

@app.get("/api/ghmc/summary")
def get_ghmc_summary(current_user=Depends(require_ghmc_admin)):

    statuses = [
        "Pending",
        "Accepted",
        "In Progress",
        "Completed",
        "Rejected",
        "Verified",
        "Reopened"
    ]

    connection = get_db_connection()
    cursor = connection.cursor(dictionary=True)

    try:
        # TOTAL INSPECTIONS
        cursor.execute(
            "SELECT COUNT(*) AS total FROM inspections"
        )
        total_inspections = cursor.fetchone()["total"]

        # TOTAL TASKS
        cursor.execute(
            "SELECT COUNT(*) AS total FROM department_tasks"
        )
        total_tasks = cursor.fetchone()["total"]

        # UNASSIGNED TASKS
        cursor.execute(
            """
            SELECT COUNT(*) AS total
            FROM department_tasks
            WHERE department = 'unassigned'
            """
        )
        unassigned_count = cursor.fetchone()["total"]

        # OVERALL STATUS COUNTS
        cursor.execute(
            """
            SELECT status, COUNT(*) AS total
            FROM department_tasks
            GROUP BY status
            """
        )

        status_rows = cursor.fetchall()

        overall_statuses = {
            status: 0 for status in statuses
        }

        for row in status_rows:
            if row["status"] in overall_statuses:
                overall_statuses[row["status"]] = row["total"]

        # COMPLETED COUNT INCLUDES VERIFIED TASKS
        completed_tasks = (
            overall_statuses["Completed"] +
            overall_statuses["Verified"]
        )

        # DEPARTMENT-WISE SUMMARY
        department_summary = {}

        for department_key, department_name in DEPARTMENTS.items():

            cursor.execute(
                """
                SELECT status, COUNT(*) AS total
                FROM department_tasks
                WHERE department = %s
                GROUP BY status
                """,
                (department_key,)
            )

            rows = cursor.fetchall()

            department_statuses = {
                status: 0 for status in statuses
            }

            for row in rows:
                if row["status"] in department_statuses:
                    department_statuses[row["status"]] = row["total"]

            department_completed = (
                department_statuses["Completed"] +
                department_statuses["Verified"]
            )

            department_summary[department_key] = {
                "name": department_name,
                "total": sum(department_statuses.values()),
                "completed_tasks": department_completed,
                "statuses": department_statuses
            }

        # RECENT TASKS
        cursor.execute(
            """
            SELECT *
            FROM department_tasks
            ORDER BY created_at DESC, id DESC
            LIMIT 10
            """
        )

        recent_tasks = cursor.fetchall()

        for task in recent_tasks:
            task["status_history"] = get_task_history(
                cursor,
                task["id"]
            )

        return {
            "total_inspections": total_inspections,
            "total_tasks": total_tasks,
            "unassigned_tasks": unassigned_count,

            # Actual individual status counts
            "overall_statuses": overall_statuses,

            # Completed + Verified combined count
            "completed_tasks": completed_tasks,

            "departments": department_summary,

            "recent_tasks": serialize_row(recent_tasks)
        }

    finally:
        cursor.close()
        connection.close()





# ==========================================
# 18. SERVE UPLOADED PHOTOS
# ==========================================

app.mount(
    "/uploads",
    StaticFiles(directory="uploads"),
    name="uploads"
)


# ==========================================
# 19. SERVE HTML, CSS AND JAVASCRIPT
# ==========================================

app.mount(
    "/",
    StaticFiles(directory=".", html=True),
    name="static"
)
