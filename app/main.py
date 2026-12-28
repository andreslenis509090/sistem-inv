"""Punto de entrada de Inventory Manager API con FastAPI, CORS y rutas."""

import psycopg
from fastapi import Depends, FastAPI, Path, Query, status
from fastapi.middleware.cors import CORSMiddleware

from app import services
from app.database import get_db
from app.schemas import (
    CategoriaCreate,
    CategoriaResponse,
    KardexResponse,
    MovimientoConStockResponse,
    MovimientoCreate,
    MovimientoDetalleResponse,
    ProductoBajoStockResponse,
    ProductoCreate,
    ProductoResponse,
)

app = FastAPI(
    title="Inventory Manager API",
    description="API REST para gestión de inventario y Kardex con FastAPI y PostgreSQL (psycopg).",
    version="1.0.0",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.get("/", tags=["Health"])
def health_check() -> dict[str, str]:
    """Verifica que el servicio esté activo."""
    return {"status": "ok", "service": "inventory-manager-api"}


@app.get(
    "/categorias",
    response_model=list[CategoriaResponse],
    tags=["Categorías"],
)
def listar_categorias(conn: psycopg.Connection = Depends(get_db)) -> list[dict]:
    """Lista todas las categorías registradas."""
    return services.listar_categorias(conn)


@app.post(
    "/categorias",
    response_model=CategoriaResponse,
    status_code=status.HTTP_201_CREATED,
    tags=["Categorías"],
)
def crear_categoria(
    payload: CategoriaCreate,
    conn: psycopg.Connection = Depends(get_db),
) -> dict:
    """Crea una nueva categoría de productos."""
    return services.crear_categoria(conn, payload)


@app.post(
    "/productos",
    response_model=ProductoResponse,
    status_code=status.HTTP_201_CREATED,
    tags=["Productos"],
)
def crear_producto(
    payload: ProductoCreate,
    conn: psycopg.Connection = Depends(get_db),
) -> dict:
    """Crea un nuevo producto en el inventario."""
    return services.crear_producto(conn, payload)


@app.get(
    "/productos",
    response_model=list[ProductoResponse],
    tags=["Productos"],
)
def listar_productos(conn: psycopg.Connection = Depends(get_db)) -> list[dict]:
    """Lista todos los productos con su categoría asociada (LEFT JOIN)."""
    return services.listar_productos(conn)


@app.get(
    "/productos/bajo-stock",
    response_model=list[ProductoBajoStockResponse],
    tags=["Productos"],
)
def listar_productos_bajo_stock(
    conn: psycopg.Connection = Depends(get_db),
) -> list[dict]:
    """Lista los productos cuyo stock actual es menor o igual al stock mínimo."""
    return services.listar_productos_bajo_stock(conn)


@app.get(
    "/movimientos",
    response_model=list[MovimientoDetalleResponse],
    tags=["Movimientos"],
)
def listar_movimientos(
    limit: int = Query(default=100, ge=1, le=500, description="Máximo de movimientos a devolver"),
    conn: psycopg.Connection = Depends(get_db),
) -> list[dict]:
    """Lista los movimientos más recientes de todo el inventario."""
    return services.listar_movimientos(conn, limit=limit)


@app.post(
    "/movimientos",
    response_model=MovimientoConStockResponse,
    status_code=status.HTTP_201_CREATED,
    tags=["Movimientos"],
)
def registrar_movimiento(
    payload: MovimientoCreate,
    conn: psycopg.Connection = Depends(get_db),
) -> dict:
    """Registra una ENTRADA o SALIDA de inventario de forma atómica."""
    return services.registrar_movimiento(conn, payload)


@app.get(
    "/productos/{producto_id}/kardex",
    response_model=KardexResponse,
    tags=["Movimientos"],
)
def obtener_kardex(
    producto_id: int = Path(..., gt=0, description="ID del producto"),
    conn: psycopg.Connection = Depends(get_db),
) -> dict:
    """Obtiene el historial Kardex de movimientos para un producto."""
    return services.obtener_kardex(conn, producto_id)
