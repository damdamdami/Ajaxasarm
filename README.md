# ★ VALIDATEOR DINAMICS ★ — Compra. Escanea. Gana.

Aplicación web completa (Node.js + Express + SQLite/Turso) con diseño **neobrutalista
maximalista** (tema claro/oscuro automático, botones liquid glass, QR 3D animado y
enfoque mobile-first) para promociones con códigos QR pegados en productos.

## Cómo funciona

1. **Generas los QR** (panel de admin): cada QR contiene la URL de esta página + un token
   único, por ejemplo `https://tupagina.com/?token=PROMO-XXXX-XXXX-XXXX`. Al escanearlo con
   la cámara de cualquier celular, el dispositivo abre la página directamente y lee el token.
2. **El usuario canjea su QR** con el botón principal **"Canjear QR"** (input manual o
   escaneo con cámara del navegador). El escaneo se registra en la base de datos.
3. **Elige su número de boleto**: los ocupados aparecen bloqueados y tachados, los
   disponibles en verde, hay buscador de números y contador de disponibles.
4. **Confirma**: "¿Sí confirmas que deseas este número?" → el boleto queda ligado a su token.
5. **Descarga su boleto**: PDF tamaño carta firmado digitalmente (HMAC-SHA256 con el
   token original del QR escaneado). El PDF NO muestra el QR a simple vista: incluye un
   botón **"MOSTRAR MI QR"** que abre la página con la vista verificada del boleto, para
   evitar que le tomen foto o lo escaneen de un vistazo.
6. **Anti-falsificaciones**: el verificador público se movió al **panel de admin**
   (verificación manual, por cámara o subiendo el PDF del boleto; en modo ganador valida
   contra el número ganador).
7. **Sorteo**: el admin elige modo **por fecha/hora** o **por meta de canjes** (al llegar
   a N QRs canjeados, con contador público de progreso). El ganador sale **solo entre los
   boletos ya canjeados**. Al anunciarse, la página completa cambia al anuncio con los
   pasos para reclamar por correo (magicventasss@gmail.com).
8. **Escaneo múltiple**: la cámara detecta hasta 10 QR distintos en una sola toma; el
   usuario va reclamando boleto por boleto y descarga cada PDF.
9. **Zona de peligro (admin)**: eliminar QRs sin canjear, restablecer registro de canjes,
   eliminar lotes o restablecer todo, siempre con doble confirmación.

## Panel de administración

- Acceso: icono de **engranaje ⚙** (discreto, esquina inferior derecha) → `/admin`.
- Contraseña por defecto: **1962** (cámbiala con la variable de entorno `ADMIN_PASSWORD`).
- Permite:
  - Definir el **número total de boletos**.
  - **Generar QR por volumen** (lotes de 1 a 5000) y descargar un **PDF tamaño carta** con
    cuadrícula 4×4 de líneas punteadas (16 QR por hoja, centrados) lista para imprimir y
    recortar para pegar en los productos.
  - Configurar el **sorteo**: por fecha o por meta de canjes, armar, sortear ahora o reiniciar.
  - **Verificar boletos** (manual, con cámara o subiendo el PDF) y validar al ganador.
  - **Zona de peligro**: borrados con doble confirmación y restablecimiento total.
  - Ver estadísticas: QR generados, escaneados, canjeados, visitas, lotes.

## Uso

```bash
npm install
npm start            # http://localhost:3000
```

Variables de entorno opcionales:

| Variable         | Descripción                                              | Por defecto        |
|------------------|----------------------------------------------------------|--------------------|
| `PORT`           | Puerto del servidor                                      | `3000`             |
| `ADMIN_PASSWORD` | Contraseña del panel de admin                            | `1962`             |
| `BASE_URL`       | URL pública usada dentro de los QR (si no, se autodetecta) | host de la petición |
| `DB_PATH`        | Ruta del archivo SQLite                                  | `./data.sqlite`    |

> Importante: define `BASE_URL` con tu dominio real antes de generar los lotes definitivos,
> porque esa URL es la que quedarán impresa dentro de cada QR.

## Estructura

```
server.js          Servidor Express y todas las rutas (públicas y admin)
db.js              SQLite (tokens, lotes, ajustes, estado del sorteo)
lib/signature.js   Firma digital HMAC-SHA256 (token + boleto)
lib/pdf.js         PDF del boleto firmado y PDF multipágina de lotes de QR
public/            Frontend retro (index, admin, estilos y scripts)
```

## Notas de seguridad

- La firma es HMAC-SHA256 con una clave secreta generada automáticamente y guardada en la
  base de datos; sin ella no se puede falsificar un código de verificación válido.
- La comparación de la contraseña y de las firmas es en tiempo constante.
- La cookie de sesión del admin es `HttpOnly` y expira en 8 horas.
