"""Configuración de conexión a PostgreSQL (Supabase) usando psycopg v3."""

import os
from collections.abc import Generator

import psycopg
from dotenv import load_dotenv
from psycopg.rows import dict_row

load_dotenv()


def get_database_url() -> str:
    """Obtiene DATABASE_URL desde las variables de entorno."""
    database_url = os.getenv("DATABASE_URL")
    if not database_url:
        raise RuntimeError(
            "La variable de entorno DATABASE_URL no está configurada. "
            "Copia .env.example a .env y define tu cadena de conexión de Supabase."
        )
    return database_url


def get_connection() -> psycopg.Connection:
    """Crea una nueva conexión a PostgreSQL con dict_row y transacciones explícitas.

    prepare_threshold=None evita errores de sentencias preparadas cuando se usa
    el transaction pooler de Supabase (PgBouncer en puerto 6543).
    """
    return psycopg.connect(
        get_database_url(),
        row_factory=dict_row,
        autocommit=False,
        prepare_threshold=None,
    )


def get_db() -> Generator[psycopg.Connection, None, None]:
    """Dependencia de FastAPI que entrega una conexión por petición y la cierra al finalizar."""
    conn = get_connection()
    try:
        yield conn
    finally:
        conn.close()
