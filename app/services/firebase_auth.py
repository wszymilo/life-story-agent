import json
from typing import Any

import firebase_admin
from firebase_admin import auth, credentials
from fastapi import HTTPException, status
from structlog import get_logger

logger = get_logger()

_firebase_app: firebase_admin.App | None = None


def init_firebase(
    credentials_json: str | None = None,
    emulator_host: str | None = None,
    project_id: str | None = None,
) -> None:
    """Initialize the Firebase Admin app once for the process.

    Inputs: a service-account JSON string, or an Auth emulator host plus an
    optional project id. A service account wins when both are supplied. Calling
    this again after initialization is a no-op.
    Outputs: ``None``; the module-level ``_firebase_app`` is set on success.
    Errors: raises ``ValueError`` for malformed credentials JSON, and re-raises
    Firebase initialization failures unchanged.
    Side effects: initializes the global Firebase app and logs metadata only
    (project id, emulator host, error text), never credentials.
    """
    global _firebase_app
    if _firebase_app is not None:
        return

    if credentials_json:
        try:
            cred_dict = json.loads(credentials_json)
            cred = credentials.Certificate(cred_dict)
            _firebase_app = firebase_admin.initialize_app(cred)
            logger.info("firebase_initialized", project_id=cred_dict.get("project_id"))
        except json.JSONDecodeError as e:
            logger.error("firebase_invalid_credentials_json", error=str(e))
            raise ValueError("Invalid Firebase credentials JSON")
        except Exception as e:
            logger.error("firebase_init_failed", error=str(e))
            raise
        return

    if emulator_host:
        try:
            options = {"projectId": project_id} if project_id else None
            _firebase_app = firebase_admin.initialize_app(options=options)
            logger.info(
                "firebase_initialized_emulator",
                host=emulator_host,
                project_id=project_id,
            )
        except Exception as e:
            logger.error("firebase_emulator_init_failed", error=str(e))
            raise
        return

    logger.warning("firebase_credentials not configured, skipping initialization")


def verify_firebase_token(id_token: str) -> dict[str, Any]:
    if _firebase_app is None:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Firebase not initialized",
        )

    try:
        decoded = auth.verify_id_token(id_token, app=_firebase_app)
        return decoded
    except auth.ExpiredIdTokenError:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Token has expired",
        )
    except auth.InvalidIdTokenError as e:
        logger.warning("firebase_invalid_token", error=str(e))
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid token",
        )
    except Exception as e:
        logger.error("firebase_token_verification_failed", error=str(e))
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail=f"Token verification failed: {str(e)}",
        )


def get_firebase_user_by_email(email: str) -> auth.UserRecord | None:
    if _firebase_app is None:
        return None
    try:
        return auth.get_user_by_email(email, app=_firebase_app)
    except auth.UserNotFoundError:
        return None
    except Exception as e:
        logger.error("firebase_get_user_by_email_failed", error=str(e))
        return None


def create_firebase_user(email: str) -> auth.UserRecord:
    if _firebase_app is None:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Firebase not initialized",
        )
    try:
        user = auth.create_user(email=email, app=_firebase_app)
        logger.info("firebase_user_created", uid=user.uid, email=email)
        return user
    except Exception as e:
        logger.error("firebase_create_user_failed", error=str(e))
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=f"Failed to create user: {str(e)}",
        )