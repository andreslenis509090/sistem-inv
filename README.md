# Inventory Manager API

API REST de gestión de inventario y Kardex construida con **Python**, **FastAPI**, **Pydantic** y **psycopg (SQL puro parametrizado)** sobre **PostgreSQL (Supabase)**.

## Stack tecnológico

- **FastAPI** — Framework web y documentación interactiva (OpenAPI/Swagger)
- **Pydantic v2** — Validación de datos de entrada y salida
- **psycopg v3** — Driver PostgreSQL con `dict_row`, consultas parametrizadas (`%s`) y transacciones explícitas
- **python-dotenv** — Carga de variables de entorno desde `.env`
- **Uvicorn** — Servidor ASGI
- **Supabase (PostgreSQL)** — Base de datos relacional alojada

## Estructura del proyecto

```text
inventory-manager-api/
├── app/
│   ├── __init__.py
│   ├── main.py            # Punto de entrada FastAPI, CORS y rutas
│   ├── database.py        # Conexión psycopg con dict_row y load_dotenv()
│   ├── schemas.py         # Modelos Pydantic de validación
│   └── services.py        # Lógica de negocio y transacciones SQL
├── sql/
│   └── schema.sql         # Tablas e índices para Supabase
├── .env.example
├── .gitignore
├── requirements.txt
└── README.md
```

## Endpoints

| Método | Ruta | Descripción |
| :--- | :--- | :--- |
| `GET` | `/` | Health check del servicio |
| `POST` | `/categorias` | Crea una nueva categoría |
| `POST` | `/productos` | Crea un nuevo producto (SKU único) |
| `GET` | `/productos` | Lista productos con su categoría (`LEFT JOIN`) |
| `GET` | `/productos/bajo-stock` | Lista productos con `stock_actual <= stock_minimo` e incluye `faltante` |
| `POST` | `/movimientos` | Registra `ENTRADA` o `SALIDA` de forma atómica (`SELECT ... FOR UPDATE`) |
| `GET` | `/productos/{producto_id}/kardex` | Obtiene el historial Kardex de un producto |

## Características de integridad transaccional

- Todas las consultas SQL usan parámetros `%s` (sin interpolación de strings).
- Las operaciones de escritura gestionan transacciones explícitas con `commit()` y `rollback()`.
- `POST /movimientos` bloquea la fila del producto con `SELECT ... FOR UPDATE` para evitar condiciones de carrera y rechaza cualquier `SALIDA` que deje el stock negativo (`HTTP 400`).

## Instalación y ejecución

### 1. Crear entorno virtual e instalar dependencias

En Windows (PowerShell):

```powershell
cd inventory-manager-api
python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r requirements.txt
```

### 2. Configurar la base de datos en Supabase

1. Abre tu proyecto en Supabase y ve al **SQL Editor**.
2. Copia y ejecuta el contenido completo de `sql/schema.sql`.
3. En **Project Settings → Database** (o botón **Connect**), copia tu cadena de conexión PostgreSQL.
   - Si usas **Direct connection**, asegúrate de incluir `?sslmode=require`.
   - Si tu red solo soporta IPv4, usa el **Session pooler** de Supabase.

### 3. Configurar variables de entorno

```powershell
Copy-Item .env.example .env
```

Edita `.env` y reemplaza `DATABASE_URL` con tu cadena de conexión real de Supabase.

### 4. Levantar el servidor

```powershell
uvicorn app.main:app --reload
```

La documentación interactiva estará disponible en:

- Swagger UI: `http://127.0.0.1:8000/docs`
- ReDoc: `http://127.0.0.1:8000/redoc`
