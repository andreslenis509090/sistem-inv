"""Lógica de negocio y operaciones SQL parametrizadas con transacciones explícitas."""

from typing import Any

import psycopg
from fastapi import HTTPException, status

from app.schemas import CategoriaCreate, MovimientoCreate, ProductoCreate


def listar_categorias(conn: psycopg.Connection) -> list[dict[str, Any]]:
    """Lista todas las categorías ordenadas por id."""
    sql = """
        SELECT id, nombre, descripcion, creado_en
        FROM categorias
        ORDER BY id ASC;
    """
    with conn.cursor() as cur:
        cur.execute(sql)
        return cur.fetchall()


def crear_categoria(conn: psycopg.Connection, data: CategoriaCreate) -> dict[str, Any]:
    """Inserta una nueva categoría en la base de datos."""
    sql = """
        INSERT INTO categorias (nombre, descripcion)
        VALUES (%s, %s)
        RETURNING id, nombre, descripcion, creado_en;
    """
    try:
        with conn.cursor() as cur:
            cur.execute(sql, (data.nombre, data.descripcion))
            categoria = cur.fetchone()
        conn.commit()
        return categoria
    except psycopg.errors.UniqueViolation as exc:
        conn.rollback()
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"Ya existe una categoría con el nombre '{data.nombre}'.",
        ) from exc
    except Exception:
        conn.rollback()
        raise


def crear_producto(conn: psycopg.Connection, data: ProductoCreate) -> dict[str, Any]:
    """Inserta un nuevo producto y devuelve su información con el nombre de la categoría."""
    insert_sql = """
        INSERT INTO productos (
            sku,
            nombre,
            descripcion,
            categoria_id,
            precio_unitario,
            stock_actual,
            stock_minimo
        )
        VALUES (%s, %s, %s, %s, %s, %s, %s)
        RETURNING id;
    """
    select_sql = """
        SELECT
            p.id,
            p.sku,
            p.nombre,
            p.descripcion,
            p.categoria_id,
            c.nombre AS categoria_nombre,
            p.precio_unitario,
            p.stock_actual,
            p.stock_minimo,
            p.creado_en,
            p.actualizado_en
        FROM productos p
        LEFT JOIN categorias c ON c.id = p.categoria_id
        WHERE p.id = %s;
    """
    try:
        with conn.cursor() as cur:
            cur.execute(
                insert_sql,
                (
                    data.sku,
                    data.nombre,
                    data.descripcion,
                    data.categoria_id,
                    data.precio_unitario,
                    data.stock_actual,
                    data.stock_minimo,
                ),
            )
            nuevo_id = cur.fetchone()["id"]
            cur.execute(select_sql, (nuevo_id,))
            producto = cur.fetchone()
        conn.commit()
        return producto
    except psycopg.errors.UniqueViolation as exc:
        conn.rollback()
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"Ya existe un producto con el SKU '{data.sku}'.",
        ) from exc
    except psycopg.errors.ForeignKeyViolation as exc:
        conn.rollback()
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"La categoría con id={data.categoria_id} no existe.",
        ) from exc
    except psycopg.errors.CheckViolation as exc:
        conn.rollback()
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Los valores numéricos del producto no pueden ser negativos.",
        ) from exc
    except Exception:
        conn.rollback()
        raise


def listar_productos(conn: psycopg.Connection) -> list[dict[str, Any]]:
    """Lista todos los productos incluyendo el nombre de su categoría mediante LEFT JOIN."""
    sql = """
        SELECT
            p.id,
            p.sku,
            p.nombre,
            p.descripcion,
            p.categoria_id,
            c.nombre AS categoria_nombre,
            p.precio_unitario,
            p.stock_actual,
            p.stock_minimo,
            p.creado_en,
            p.actualizado_en
        FROM productos p
        LEFT JOIN categorias c ON c.id = p.categoria_id
        ORDER BY p.id ASC;
    """
    with conn.cursor() as cur:
        cur.execute(sql)
        return cur.fetchall()


def listar_productos_bajo_stock(conn: psycopg.Connection) -> list[dict[str, Any]]:
    """Lista productos donde stock_actual <= stock_minimo con la columna calculada faltante."""
    sql = """
        SELECT
            p.id,
            p.sku,
            p.nombre,
            p.descripcion,
            p.categoria_id,
            c.nombre AS categoria_nombre,
            p.precio_unitario,
            p.stock_actual,
            p.stock_minimo,
            (p.stock_minimo - p.stock_actual) AS faltante,
            p.creado_en,
            p.actualizado_en
        FROM productos p
        LEFT JOIN categorias c ON c.id = p.categoria_id
        WHERE p.stock_actual <= p.stock_minimo
        ORDER BY faltante DESC, p.id ASC;
    """
    with conn.cursor() as cur:
        cur.execute(sql)
        return cur.fetchall()


def registrar_movimiento(
    conn: psycopg.Connection,
    data: MovimientoCreate,
) -> dict[str, Any]:
    """Registra una ENTRADA o SALIDA y actualiza el stock de forma atómica con SELECT ... FOR UPDATE."""
    lock_sql = """
        SELECT id, stock_actual
        FROM productos
        WHERE id = %s
        FOR UPDATE;
    """
    update_sql = """
        UPDATE productos
        SET stock_actual = %s,
            actualizado_en = NOW()
        WHERE id = %s;
    """
    insert_mov_sql = """
        INSERT INTO movimientos_inventario (producto_id, tipo, cantidad, motivo)
        VALUES (%s, %s, %s, %s)
        RETURNING id, producto_id, tipo, cantidad, motivo, fecha;
    """
    try:
        with conn.cursor() as cur:
            cur.execute(lock_sql, (data.producto_id,))
            producto = cur.fetchone()

            if producto is None:
                conn.rollback()
                raise HTTPException(
                    status_code=status.HTTP_404_NOT_FOUND,
                    detail=f"Producto con id={data.producto_id} no encontrado.",
                )

            stock_anterior: int = producto["stock_actual"]

            if data.tipo == "ENTRADA":
                nuevo_stock = stock_anterior + data.cantidad
            else:
                nuevo_stock = stock_anterior - data.cantidad
                if nuevo_stock < 0:
                    conn.rollback()
                    raise HTTPException(
                        status_code=status.HTTP_400_BAD_REQUEST,
                        detail=(
                            f"Stock insuficiente para realizar la SALIDA. "
                            f"Stock actual: {stock_anterior}, cantidad solicitada: {data.cantidad}."
                        ),
                    )

            cur.execute(update_sql, (nuevo_stock, data.producto_id))
            cur.execute(
                insert_mov_sql,
                (data.producto_id, data.tipo, data.cantidad, data.motivo),
            )
            movimiento = cur.fetchone()

        conn.commit()
        return {
            **movimiento,
            "stock_anterior": stock_anterior,
            "stock_actual": nuevo_stock,
        }
    except HTTPException:
        raise
    except psycopg.errors.CheckViolation as exc:
        conn.rollback()
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="El movimiento viola una restricción de integridad de inventario.",
        ) from exc
    except Exception:
        conn.rollback()
        raise


def listar_movimientos(
    conn: psycopg.Connection,
    limit: int = 100,
) -> list[dict[str, Any]]:
    """Lista los movimientos más recientes junto con SKU y nombre del producto."""
    sql = """
        SELECT
            m.id,
            m.producto_id,
            p.sku AS producto_sku,
            p.nombre AS producto_nombre,
            m.tipo,
            m.cantidad,
            m.motivo,
            m.fecha
        FROM movimientos_inventario m
        INNER JOIN productos p ON p.id = m.producto_id
        ORDER BY m.fecha DESC, m.id DESC
        LIMIT %s;
    """
    with conn.cursor() as cur:
        cur.execute(sql, (limit,))
        return cur.fetchall()


def obtener_kardex(conn: psycopg.Connection, producto_id: int) -> dict[str, Any]:
    """Obtiene el historial de movimientos (Kardex) de un producto específico."""
    producto_sql = """
        SELECT id, sku, nombre, stock_actual
        FROM productos
        WHERE id = %s;
    """
    movimientos_sql = """
        SELECT id, producto_id, tipo, cantidad, motivo, fecha
        FROM movimientos_inventario
        WHERE producto_id = %s
        ORDER BY fecha DESC, id DESC;
    """
    with conn.cursor() as cur:
        cur.execute(producto_sql, (producto_id,))
        producto = cur.fetchone()

        if producto is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail=f"Producto con id={producto_id} no encontrado.",
            )

        cur.execute(movimientos_sql, (producto_id,))
        movimientos = cur.fetchall()

    return {
        "producto_id": producto["id"],
        "sku": producto["sku"],
        "nombre": producto["nombre"],
        "stock_actual": producto["stock_actual"],
        "movimientos": movimientos,
    }
