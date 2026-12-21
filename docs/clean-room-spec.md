# SplitCraft — Especificación Clean-Room (UX, Flujos y Arquitectura)

> **Nota Clean-Room:** Este documento describe patrones de interfaz, flujos funcionales y arquitectura de datos para construir **SplitCraft** (alternativa propia, gratuita y full-stack), basados en un relevamiento clean-room de patrones de uso estándar de aplicaciones de división de gastos (sin copiar código fuente, activos, logos ni textos propietarios).

---

## 1. Herramientas de Relevamiento Instaladas

- **Craft Anything (`storytold/craft-anything` `v0.7.0` portable Windows x64):**
  - Ubicación local (excluida en `.gitignore`): `tools/craft-anything/craft-anything-0.7.0-windows-x64-portable/`
  - Binarios verificados: `craft-anything.exe` (GUI) y `craft-anything-cli.exe` (`0.7.0`).
  - Uso previsto: comparación visual clean-room en múltiples anchos de pantalla al construir las pantallas de SplitCraft (`SC-4`).

---

## 2. Arquitectura de Navegación y Layout

### Desktop (3 columnas responsivas, colapsable a 1 columna en móvil)
1. **Top Bar:** Marca **SplitCraft**, selector rápido de tema (claro/oscuro) y menú de usuario (opcional para admins).
2. **Sidebar Izquierda:**
   - Navegación principal: *Panel general*, *Actividad reciente*, *Todos los gastos*, *Importar WhatsApp*.
   - Buscador/filtro rápido por nombre de grupo o participante.
   - Lista de **Grupos** con botón `+ Nuevo grupo` y colapso automático de grupos saldados hace más de 30 días.
3. **Columna Central (Contenido Principal):**
   - Header con título del grupo, cantidad de participantes y 3 acciones principales:
     - **+ Agregar gasto** (primario)
     - **Saldar deuda (Settle Up)** (secundario)
     - **Importar WhatsApp / Compartir link** (diferenciales de SplitCraft)
   - Feed cronológico de gastos y pagos agrupados por **Mes y Año** (ej. `diciembre 2026`), con acción *"Resumen imprimible / Copiar para WhatsApp"*.
4. **Panel Derecho (Pestañas de contexto del grupo):**
   - **Saldos:** Estado de simplificación de deudas (`ACTIVADO` por defecto), saldo neto por participante (`recupera $X` / `debe $X` / `saldado`) y bloque destacado **"Quién le debe a quién"** con botones directos de *Saldar* y *Copiar para WhatsApp*.
   - **Tendencias:** Total gastado del grupo, gasto por categoría y aporte por participante.
   - **Pizarra (Notas compartidas):** Notas libres del viaje/grupo (ej. alias/CBU para transferir, reglas del grupo).
   - **Configuración:** Link compartible (`/g/:shareToken`), moneda por defecto (`ARS`), exportar CSV y editar/archivar grupo.

---

## 3. Flujos Clave Relevados

### 3.1 Fila de Gasto y Detalle Expandible
Cada fila en el feed muestra 3 columnas:
1. **Fecha + Categoría + Descripción:** badge compacto (`dic · 20`), ícono de categoría, título del gasto y badge de comentarios/evidencia (cita de WhatsApp si fue importado).
2. **Pagador:** `"<Nombre> pagó $X"` o `"<N> personas pagaron $X"`.
3. **Participación / Estado:** monto por persona o badge de salvedad (ej. `"Oro 0.5x"`, `"Sin Facu"`).

Al hacer clic en una fila se despliega un panel inline con:
- Header con categoría, monto total, fecha y botón **Editar gasto**.
- Desglose exacto de cuánto pagó y cuánto debe cada participante (en centavos exactos).
- Notas, cita original de WhatsApp (si aplica) y comentarios del grupo.

### 3.2 Modal "Agregar / Editar Gasto"
Campos y controles:
- **Descripción** y **Categoría** (8 grupos: *Comidas y bebidas*, *Alojamiento/Casa*, *Transporte/Nafta*, *Almacén/Super*, *Entretenimiento*, *Servicios*, *Varios*, *Sin categoría*).
- **Moneda** (`ARS`, `USD`, `EUR`, etc.) y **Monto** (numérico).
- **Resumen interactivo en frase:** `"Pagado por [Persona / Varias personas] y dividido [Modo]"` con vista previa en vivo de cuánto le toca a cada uno.
- **Modos de división soportados en SplitCraft:**
  1. `=` **Partes iguales (todos los activos):** checkboxes por participante.
  2. `1.23` **Cantidades exactas (`$`):** monto exacto por persona con validación de diferencia restante en vivo.
  3. `%` **Porcentajes (`%`):** porcentaje por persona sumando 100%.
  4. **Cuotas / Pesos (`0.5x`, `1x`, `2x`):** ideal para viajes donde alguien fue menos días (como *Oro = 0.5x* en *Viaje finde 19/12*).
  5. `+/-` **Ajustes sobre equitativo:** suma/resta fija sobre la división igualitaria.
- **Metadatos:** Fecha, Notas / evidencia de chat y Grupo.

### 3.3 Modal "Saldar Deuda (Settle Up)"
Flujo simplificado en un solo paso (sin integraciones pagas obligatorias):
- Cabecera visual `<Pagador> → <Receptor>` con selectores clicables (pre-llenados si se abre desde una transferencia sugerida de *"Quién le debe a quién"*).
- **Moneda** y **Monto** (pre-llenado con el saldo sugerido).
- **Fecha** y **Nota / comprobante** (opcional, ej. *"Transferencia Mercado Pago"*).
- Al guardar, se registra como fila de pago en el feed del grupo y recalcula instantáneamente los saldos y transferencias pendientes.

---

## 4. Modelo de Datos Objetivo (Neon Postgres — Ticket `SC-2`)

```sql
-- Esquema base para SplitCraft (montos almacenados en centavos BIGINT para precisión exacta)
CREATE TABLE groups (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name            TEXT NOT NULL,
  description     TEXT,
  default_currency VARCHAR(3) NOT NULL DEFAULT 'ARS',
  simplify_debts  BOOLEAN NOT NULL DEFAULT TRUE,
  whiteboard      TEXT DEFAULT '',
  share_token     TEXT UNIQUE NOT NULL,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE participants (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  group_id        UUID NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
  name            TEXT NOT NULL,
  active          BOOLEAN NOT NULL DEFAULT TRUE,
  default_weight  NUMERIC(6,2) NOT NULL DEFAULT 1.00,
  notes           TEXT,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE expenses (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  group_id        UUID NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
  description     TEXT NOT NULL,
  category        TEXT NOT NULL DEFAULT 'general',
  amount_cents    BIGINT NOT NULL CHECK (amount_cents >= 0),
  currency_code   VARCHAR(3) NOT NULL DEFAULT 'ARS',
  split_mode      TEXT NOT NULL CHECK (split_mode IN ('equal_all','equal_selected','exact','percentage','shares','adjustment')),
  expense_date    DATE NOT NULL DEFAULT CURRENT_DATE,
  notes           TEXT,
  source_quote    TEXT,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE expense_shares (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  expense_id      UUID NOT NULL REFERENCES expenses(id) ON DELETE CASCADE,
  participant_id  UUID NOT NULL REFERENCES participants(id) ON DELETE CASCADE,
  paid_cents      BIGINT NOT NULL DEFAULT 0,
  owed_cents      BIGINT NOT NULL DEFAULT 0,
  share_value     NUMERIC(10,4)
);

CREATE TABLE payments (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  group_id        UUID NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
  from_id         UUID NOT NULL REFERENCES participants(id) ON DELETE CASCADE,
  to_id           UUID NOT NULL REFERENCES participants(id) ON DELETE CASCADE,
  amount_cents    BIGINT NOT NULL CHECK (amount_cents > 0),
  currency_code   VARCHAR(3) NOT NULL DEFAULT 'ARS',
  payment_date    DATE NOT NULL DEFAULT CURRENT_DATE,
  notes           TEXT,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
```

---

## 5. Matriz de Paridad y Diferenciales (Splitwise Free vs. SplitCraft)

| Capacidad | Splitwise Free | SplitCraft (Nuestra App) |
| :--- | :--- | :--- |
| Límite diario de gastos | Limitado en plan Free | **Ilimitado** |
| Acceso a API / automatización | Bloqueado detrás de Splitwise Pro | **API REST propia + MCP abierto** |
| Importar chat de WhatsApp (`.zip`/`.txt`) | No existe | **Nativo** (parser + borrador interactivo) |
| Acceso de amigos sin crear cuenta | Requiere cuenta/invitación email | **Link compartible `/g/:shareToken`** |
| Reglas rápidas (`0.5x` por días, exclusiones) | Manual en sub-drawer | **Pesos por participante + toggles rápidos** |
| Resumen listo para pegar en WhatsApp | Solo PDF/imprimible por mes | **Botón 1-clic "Copiar resumen WhatsApp"** |
| Simplificación de deudas multimoneda | Disponible | **Nativo en centavos (`calculator.ts`)** |
| Costo de operación | Suscripción Pro para API/extras | **\$0 (Neon Free + Render Free)** |
