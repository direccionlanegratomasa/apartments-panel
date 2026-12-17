# apARTments · panel de socios

Panel para Carlos, Laura y Jorge con las ventas (informes diarios de Avirato) y los gastos de «Apartamentos Conde de Miranda» (contabilidad de Monte Segade).

- `index.html`: la página (GitHub Pages). No lleva datos: los pide al Apps Script después de entrar con usuario y contraseña.
- `apps-script/`: copia del proyecto de Apps Script «Panel apARTments» (cuenta direccion.lanegratomasa@gmail.com). Cada día hacia las 10:00 lee Drive y guarda `apartments_datos.json`.
  El archivo `acceso.gs` (huella de la contraseña) solo está en el proyecto, no aquí.
