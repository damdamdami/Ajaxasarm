# ★ PROMO QR ★ — Canjea tu QR, elige tu boleto, participa y gana

Aplicación web completa (Node.js + Express + SQLite) con estética retro años 2000 para
promociones con códigos QR pegados en productos.

## Cómo funciona

1. **Generas los QR** (panel de admin): cada QR contiene la URL de esta página + un token
   único, por ejemplo `https://tupagina.com/?token=PROMO-XXXX-XXXX-XXXX`. Al escanearlo con
   la cámara de cualquier celular, el dispositivo abre la página directamente y lee el token.
2. **El usuario canjea su QR** con el botón principal **"Canjear QR"** (input manual o
   escaneo con cámara del navegador). El escaneo se registra en la base de datos.
3. **Elige su número de boleto**: los ocupados aparecen bloqueados y tachados, los
   disponibles en verde, hay buscador de números y contador de disponibles.
4. **Confirma**: "¿Sí confirmas que deseas este número?" → el boleto queda ligado a su token.
5. **Descarga su boleto**: PDF firmado digitalmente (HMAC-SHA256 con el token original del
   QR escaneado). El PDF incluye el número, el token, el código de verificación y el propio
   QR para re-verificar.
6. **Anti-falsificaciones**: la página incluye un verificador público (token + número +
   código) y el admin puede validar el PDF subido por el ganador leyendo su firma embebida.
7. **Sorteo**: el admin define la fecha del anuncio. Al llegar la fecha, toda la página
   pública cambia a modo anuncio: **"Si eres el ganador, sube tu boleto aquí"** con el
   número ganador. El ganador sube su PDF y el servidor verifica la firma y el registro.

## Panel de administración

- Acceso: icono de **engranaje ⚙** (discreto, esquina inferior derecha) → `/admin`.
- Contraseña por defecto: **1962** (cámbiala con la variable de entorno `ADMIN_PASSWORD`).
- Permite:
  - Definir el **número total de boletos**.
  - **Generar QR por volumen** (lotes de 1 a 5000) y descargar un **PDF multipágina** con
    todos los QR del lote listos para imprimir y pegar en los productos.
  - Ver estadísticas: QR generados, escaneados, boletos reclamados, visitas, lotes.
  - Configurar el **sorteo**: fecha/hora del anuncio, armar sorteo automático, sortear
    ahora o reiniciar.
  - Ver los últimos boletos reclamados y los tokens de cada lote.

## Uso

```bash
npm install
npm start            # http://localhost:3000
```

## Poner la pagina en linea gratis (Render)

[![Deploy to Render](https://render.com/images/deploy-to-render-button.svg)](https://render.com/deploy?repo=https://github.com/damdamdami/Ajaxasarm)

1. Crea una cuenta gratis en [render.com](https://render.com) con tu GitHub.
2. Pulsa el boton de arriba (o **New → Web Service** y elige el repo `Ajaxasarm`).
3. Render leerá `render.yaml`. Cuando pida las variables:
   - `BASE_URL`: `https://validatordinamics.onrender.com`
   - `ADMIN_PASSWORD`: tu contrasena del panel (por defecto `1962`)
4. Con el plan **Free**, la web quedara en linea en `https://validatordinamics.onrender.com`.

> Aviso: el plan gratuito de Render duerme la app tras 15 minutos sin visitas
> (tarda ~1 minuto en despertar) y **borra la base de datos al reiniciar o
> redesplegar**. Para la promocion real genera los lotes de QR despues del ultimo
> despliegue; si necesitas datos persistentes, usa un plan con disco persistente.

> Importante: `BASE_URL` debe apuntar al dominio definitivo ANTES de generar los
> lotes de QR, porque esa URL queda impresa dentro de cada codigo.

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
