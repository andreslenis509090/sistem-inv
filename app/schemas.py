"""Modelos Pydantic para validación de entradas y respuestas de la API."""

from datetime import datetime
from decimal import Decimal
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator


TipoMovimiento = Literal["ENTRADA", "SALIDA"]


class CategoriaCreate(BaseModel):
    """Esquema para crear una nueva categoría."""

    nombre: str = Field(..., min_length=1, max_length=100, examples=["Electrónica"])
    descripcion: str | None = Field(default=None, max_length=500, examples=["Dispositivos y accesorios"])

    @field_validator("nombre")
    @classmethod
    def strip_nombre(cls, value: str) -> str:
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("El nombre de la categoría no puede estar vacío.")
        return cleaned


class CategoriaResponse(BaseModel):
    """Respuesta al crear o consultar una categoría."""

    model_config = ConfigDict(from_attributes=True)

    id: int
    nombre: str
    descripcion: str | None = None
    creado_en: datetime


class ProductoCreate(BaseModel):
    """Esquema para crear un nuevo producto."""

    sku: str = Field(..., min_length=1, max_length=64, examples=["TEC-001"])
    nombre: str = Field(..., min_length=1, max_length=150, examples=["Teclado Mecánico"])
    descripcion: str | None = Field(default=None, max_length=500, examples=["Switch azul, español"])
    categoria_id: int | None = Field(default=None, gt=0, examples=[1])
    precio_unitario: Decimal = Field(..., ge=0, max_digits=12, decimal_places=2, examples=[59.99])
    stock_actual: int = Field(default=0, ge=0, examples=[20])
    stock_minimo: int = Field(default=0, ge=0, examples=[5])

    @field_validator("sku", "nombre")
    @classmethod
    def strip_required_text(cls, value: str) -> str:
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("El campo no puede estar vacío.")
        return cleaned


class ProductoResponse(BaseModel):
    """Respuesta estándar de un producto (incluye categoría vía LEFT JOIN)."""

    model_config = ConfigDict(from_attributes=True)

    id: int
    sku: str
    nombre: str
    descripcion: str | None = None
    categoria_id: int | None = None
    categoria_nombre: str | None = None
    precio_unitario: Decimal
    stock_actual: int
    stock_minimo: int
    creado_en: datetime
    actualizado_en: datetime


class ProductoBajoStockResponse(ProductoResponse):
    """Respuesta para productos con stock_actual <= stock_minimo."""

    faltante: int


class MovimientoCreate(BaseModel):
    """Esquema para registrar una entrada o salida de inventario."""

    producto_id: int = Field(..., gt=0, examples=[1])
    tipo: TipoMovimiento = Field(..., examples=["ENTRADA"])
    cantidad: int = Field(..., gt=0, examples=[10])
    motivo: str = Field(..., min_length=1, max_length=500, examples=["Reposición de proveedor"])

    @field_validator("motivo")
    @classmethod
    def strip_motivo(cls, value: str) -> str:
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("El motivo no puede estar vacío.")
        return cleaned


class MovimientoResponse(BaseModel):
    """Respuesta de un movimiento registrado en el Kardex."""

    model_config = ConfigDict(from_attributes=True)

    id: int
    producto_id: int
    tipo: TipoMovimiento
    cantidad: int
    motivo: str
    fecha: datetime


class MovimientoConStockResponse(MovimientoResponse):
    """Respuesta al registrar un movimiento incluyendo el stock resultante."""

    stock_anterior: int
    stock_actual: int


class MovimientoDetalleResponse(MovimientoResponse):
    """Respuesta de un movimiento en la bitácora global con datos del producto."""

    producto_sku: str
    producto_nombre: str


class KardexResponse(BaseModel):
    """Historial Kardex completo de un producto."""

    producto_id: int
    sku: str
    nombre: str
    stock_actual: int
    movimientos: list[MovimientoResponse]
