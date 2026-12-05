
import os
import base64
import hashlib
import getpass
import mysql.connector
from dotenv import load_dotenv

load_dotenv()

user_id = input("Enter NEW User ID: ").strip().upper()

if user_id.startswith("INS"):
    role = "inspector"
elif user_id.startswith("GHMC"):
    role = "ghmc_admin"
else:
    print("Invalid ID. Use INS or GHMC prefix.")
    raise SystemExit

password = getpass.getpass("Enter Password: ")
confirm = getpass.getpass("Confirm Password: ")

if len(password) < 8:
    print("Password must be at least 8 characters.")
    raise SystemExit

if password != confirm:
    print("Passwords do not match!")
    raise SystemExit

salt = os.urandom(16)
hashed = hashlib.pbkdf2_hmac(
    "sha256", password.encode("utf-8"), salt, 310000
)

password_hash = (
    "pbkdf2_sha256$310000$"
    + base64.urlsafe_b64encode(salt).decode()
    + "$"
    + base64.urlsafe_b64encode(hashed).decode()
)

con = mysql.connector.connect(
    host=os.getenv("MYSQL_HOST", "localhost"),
    port=int(os.getenv("MYSQL_PORT", "3306")),
    user=os.getenv("MYSQL_USER", "root"),
    password=os.getenv("MYSQL_PASSWORD", "Suchi@1234"),
    database=os.getenv("MYSQL_DATABASE", "roadguard_injury_db")
)

cursor = con.cursor()

try:
    cursor.execute(
        """
        INSERT INTO roadguard_users
        (user_id, password_hash, role)
        VALUES (%s, %s, %s)
        """,
        (user_id, password_hash, role)
    )
    con.commit()
    print("NEW ACCOUNT CREATED SUCCESSFULLY!")
    print("User ID:", user_id)
    print("Role:", role)

except mysql.connector.IntegrityError:
    print("This ID already exists. Please use a different ID.")

except mysql.connector.Error as error:
    con.rollback()
    print("Database error:", error)

finally:
    cursor.close()
    con.close()
