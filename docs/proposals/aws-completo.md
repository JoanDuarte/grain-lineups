# Propuesta: pasar todo grain-lineups a AWS

Escrita el 23 de diciembre de 2026. Es solo un documento: no cambia el sitio, no despliega nada y no gasta nada.

## En corto

- **Se puede, y es barato.** Calculo menos de USD 1 al mes de AWS por el sitio, más hasta USD 0,55 si Ergo escribe la nota.
- **Son seis pasos, cada uno con tu sí.** Cloudflare sigue sirviendo el sitio hasta el paso 5 y se apaga en el 6, el último.
- **Una parte queda fuera de AWS.** Claude juzga la nota semanal y tu cuenta no tiene Claude en Bedrock. Ese juez seguiría en Vercel AI Gateway, como hoy.
- **Los puertos del sur ya están casi hechos.** El sitio ya guarda Bahía Blanca, Quequén, Nueva Palmira y Montevideo. Brasil es el trabajo nuevo.

## Cómo quedaría

| Hoy en Cloudflare | En AWS | Para qué |
|---|---|---|
| Worker público | CloudFront, API Gateway y Lambda | Mostrar la página, la API y el MCP |
| Worker del cron | EventBridge Scheduler y otra Lambda | Leer las fuentes de lunes a viernes |
| Base D1 (SQLite) | El mismo SQLite, como archivo en S3 | Guardar cada edición |
| KV | DynamoDB | Guardar los inicios de sesión del MCP |
| R2 | S3 | Guardar los originales de MAGyP |
| Secretos | Parameter Store | Guardar las claves fuera del repo |

Todo sale de una plantilla del repo. Con ella, otra persona también podría instalarlo en su propia cuenta de AWS, y reemplaza al botón *Deploy to Cloudflare*.

**Por qué SQLite en S3.** La base se escribe una vez por día hábil, así que las consultas de hoy sirven sin reescribirlas. Solo la Lambda del cron escribiría, de a una por vez. Hoy un administrador también puede escribir desde el MCP, así que esos dos comandos pasarían a llamar a esa Lambda. La base crecería unos 40 MB por año con las fuentes actuales (estimación). Si pasa de 300 MB o necesita varios escritores, hay que cambiar de base. La otra opción simple es un servidor Lightsail desde [USD 5 al mes](https://aws.amazon.com/lightsail/pricing/), pero tendrías que mantenerlo.

**Qué probé.** Corrí la API y el MCP en Node, fuera de Cloudflare, con una copia de la base del 7 de diciembre. Respondieron bien, con reemplazos provisorios para las piezas de Cloudflare. No probé la página, la carga diaria, un inicio de sesión completo ni nada dentro de AWS.

## Los pasos

El costo es lo que cada paso suma por mes, sin impuestos ni créditos.

| Paso | Qué se hace | USD al mes | Riesgo principal | Cómo se vuelve atrás |
|---|---|---|---|---|
| 1. Cuenta | Revisar el plan de la cuenta y el presupuesto. Crear un permiso solo para desplegar | 0 | Si la cuenta está en el plan gratis, se cierra a los 6 meses o al acabarse los créditos | No hay nada que deshacer |
| 2. Carga diaria | Copiar la base y correr el cron también en AWS | Menos de 0,20 | NABSA recibe más descargas mientras corren los dos: unas 8 por día en vez de 5 | Borrar lo creado en AWS |
| 3. Sitio de prueba | Página, API y MCP en una dirección de prueba. Pasar las pruebas y el entorno local, que hoy corren sobre herramientas de Cloudflare | Menos de 0,30 | El inicio de sesión usa una librería hecha para Cloudflare | Borrar lo creado en AWS |
| 4. Nota semanal | Ergo escribe y Claude juzga | Hasta 0,55 de Ergo, más unos 0,14 del juez | Ergo solo pasó 5 notas de prueba | Volver a Sonnet con un ajuste |
| 5. Dirección propia | Publicar en `grain.joanduarte.com` y cambiar los links | 0 | Un link olvidado, o clientes MCP sin reconectar | Volver a los links viejos: Cloudflare sigue prendido |
| 6. Apagar Cloudflare | Bajar una copia final y borrar los Workers, D1, KV y R2. Recomiendo dejar solo una redirección | 0 | Es el único paso que no se deshace | Restaurar la copia en una instalación nueva |

### Cuándo se pasa al siguiente

1. **Cuenta.** La consola dice que la cuenta tiene plan pago. CloudFront tiene un plan de USD 0, pero [no acepta cuentas en Free Tier](https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/flat-rate-pricing-plan.html).
2. **Carga diaria.** AWS y Cloudflare guardaron las mismas ediciones durante 10 días hábiles seguidos. Lo cuenta `npm run aws:compare` ([paso 17](aws-pasos.md#paso-17-espera-10-días-hábiles-iguales)).
3. **Sitio de prueba.** Las pruebas pasan en Node, el entorno de Lambda, y la página y el MCP dan las mismas respuestas en los dos lados.
4. **Nota semanal.** Ergo acierta al menos el 95 % de los 24 casos, el mismo piso que Claude. Esa prueba cuenta como máximo USD 2,64 del tope de USD 5. Si no llega, Sonnet sigue escribiendo.
5. **Dirección propia.** El sitio anduvo 30 días en AWS sin perder ediciones.
6. **Apagar Cloudflare.** Das un sí aparte, después de ver la copia final restaurada.

### Tres cuidados antes de gastar o desplegar

- **La protección de producción solo conoce Cloudflare.** Antes del paso 2 hay que ampliarla, para que ningún agente despliegue en AWS sin tu sí.
- **[El presupuesto de USD 5](aws-pasos.md) es de toda la cuenta.** El sitio y las pruebas de Ergo van a sumar juntos. Hoy el bloqueo automático frena solo al usuario de pruebas, no al sitio. Por eso el paso 3 pone un límite de pedidos por persona y otro total.
- **El tope de Ergo vive en tu computadora.** En el paso 4 hay que llevar ese conteo a AWS. También hay que cambiar la regla del repo que hoy prohíbe Bedrock en el sitio.

### De dónde salen los costos

Supongo 100.000 pedidos al mes, de 0,2 segundos y con 1 GB de memoria. No medí las visitas reales. Los precios son de us-east-1, vistos el 23 de diciembre de 2026.

| Servicio | Precio de lista | Con ese uso |
|---|---|---|
| [CloudFront](https://aws.amazon.com/cloudfront/pricing/) | Plan de USD 0: 1 millón de pedidos y 100 GB, con protección y sin cargos por exceso | 0 |
| [Lambda](https://aws.amazon.com/lambda/pricing/) | Gratis hasta 1 millón de pedidos y 400.000 GB-segundo | 0 (usa 20.000 GB-segundo) |
| [API Gateway](https://aws.amazon.com/api-gateway/pricing/) | USD 1 por millón de pedidos | 0,10 |
| [S3](https://aws.amazon.com/s3/pricing/) | USD 0,023 por GB | 0,05, con 30 copias de la base |
| [DynamoDB](https://aws.amazon.com/dynamodb/pricing/on-demand/) | 25 GB gratis; USD 0,625 por millón de escrituras | Menos de 0,01 |
| [Ergo](https://docs.aws.amazon.com/bedrock/latest/userguide/model-card-amazon-ergo-1-0.html) | USD 1 por millón de tokens de entrada y USD 3 de salida | 0,55 como máximo: 5 viernes, 2 intentos |

[EventBridge Scheduler](https://aws.amazon.com/eventbridge/pricing/), [CloudWatch](https://aws.amazon.com/cloudwatch/pricing/) y [Parameter Store](https://aws.amazon.com/systems-manager/pricing/) quedan dentro de lo gratis.

El juez cuesta unos USD 0,027 por nota, según [nuestra evaluación](../evals.md#results). Lo cobra Vercel, no AWS, y ya existe hoy. No vi tu factura de Cloudflare, así que no calculo un ahorro.

## Links que hay que cambiar

Conviene una dirección tuya, para no cambiar los links otra vez si algún día cambias de proveedor. El DNS de `joanduarte.com` está en Vercel, así que alcanza con agregar ahí los registros.

| Lugar | Qué cambia |
|---|---|
| README del repo | El botón de la demo y los links a la API |
| `docs/` | `deploy.md` completo, más la dirección y el proveedor en `engineering.md` y `auth.md` |
| Datos del repo en GitHub | La dirección del sitio y la descripción, que dice "on Cloudflare Workers" |
| README de tu perfil de GitHub | El link a la demo y "Cloudflare Workers" |
| CV | El link a la demo y las menciones a Cloudflare |
| Sitio personal | Nada obligatorio: enlaza a GitHub, no a la demo |
| Video de la demo | El cierre muestra la dirección vieja y dice "on Cloudflare". Hay que regrabar el final y los subtítulos |
| Alerta diaria y skill de verificación | La dirección que revisan |
| Clientes MCP | Cada persona vuelve a conectar con la dirección nueva |
| LinkedIn | No lo revisé. Míralo tú |

**Los links ya compartidos apuntan a la dirección vieja.** Si borras todo en Cloudflare, dejan de andar. Recomiendo dejar allí solo una redirección, que entra en [el plan gratis](https://developers.cloudflare.com/workers/platform/pricing/). Si prefieres cerrar todo, lo decides en el paso 6.

## Más puertos

Van en este orden, cada uno con su propio PR. El grupo 1 no depende de AWS y puede hacerse ya. Brasil conviene después del paso 5, para no mover y agrandar a la vez. No sumo costo por los puertos: son pocos datos más.

**Ningún puerto da un permiso escrito.** Que no haya términos no significa que esté permitido. Esto no es un consejo legal.

| Grupo | Puerto | Qué hay hoy | Permiso | Riesgo |
|---|---|---|---|---|
| 1 | Bahía Blanca | Ya está en el sitio: 45 buques | [NABSA](https://www.nabsa.com.ar/): "All rights reserved" | Medio |
| 1 | Quequén | Ya está, con el nombre Necochea: 16 buques | El mismo de NABSA | Medio |
| 1 | Nueva Palmira | Se guarda, falta el botón: 3 buques | El mismo de NABSA | Medio |
| 1 | Montevideo | Se guarda, falta el botón: 6 buques | El mismo de NABSA | Medio |
| 2 | Paranaguá | [Página oficial](https://www.appaweb.appa.pr.gov.br/appaweb/pesquisa.aspx?WCI=relLineUpRetroativo) con carga, toneladas y fecha | No encontré términos | Medio |
| 2 | Santos | Cuatro páginas oficiales con carga y toneladas | Solo [política de privacidad](https://www.portodesantos.com.br/informacao/termo-de-privacidade/). `robots.txt` permite esas páginas | Medio |
| 3 | Itaqui | PDF diario, el único de los cuatro de Brasil que trae al exportador | "Todos os direitos reservados" y [política de privacidad](https://www.portodoitaqui.com.br/transparencia/politica-de-privacidade-de-dados) | Medio a alto: publica nombres de empresas |
| 3 | São Francisco do Sul | PDF oficial en una dirección fija | Solo [política de privacidad](https://portosaofrancisco.com.br/termo-privacidade/) | Medio a alto: rechaza programas simples |

Los buques son los de granos y derivados en la edición de NABSA del 22 de diciembre.

- **Grupo 1.** Falta agregar los dos botones y corregir la nota, que solo habla de puertos argentinos. En Uruguay no habrá "días de line-up", porque ese cálculo usa datos de MAGyP. El exportador casi siempre viene vacío: aparece en 4 de los 45 buques de Bahía Blanca.
- **Grupos 2 y 3.** La página y varias consultas dan por hecho que la única fuente de buques es NABSA. Cambiar eso es el trabajo grande, y se hace una sola vez, con Paranaguá.
- **Antes de programar cada puerto de Brasil,** hay que confirmar que responde desde AWS. La investigación se hizo desde una computadora. Si un puerto bloquea el programa, no lo disfrazamos: pedimos permiso o lo dejamos afuera.
- **Qué publicamos.** Lo mismo que con NABSA: datos ordenados y la fuente citada, nunca el archivo original. Recomiendo pedirle permiso por escrito a NABSA, porque cubre cuatro puertos y el sitio actual. Ese mail necesita tu sí.

EE. UU., Canadá y un agente que mande alertas quedan afuera.

## Qué decides ahora

1. ¿Empiezo por el paso 1, que no gasta nada?
2. ¿Agrego ya los botones de Nueva Palmira y Montevideo?
3. ¿Le pedimos permiso por escrito a NABSA?

Lo demás se decide al llegar a cada paso.

## Tres preguntas para la reunión del 18 de enero

Son para alguien que trabaja en commodities. Conviene hacerlas antes de construir Brasil.

1. **Puertos y datos.** ¿Qué puertos mira primero una mesa de granos, y qué dato le falta hoy: el exportador, las toneladas o la espera? *Decide el orden de Brasil, y si Itaqui sube por traer al exportador.*
2. **Permisos.** ¿Tu empresa puede usar line-ups que publica una agencia o un puerto sin términos claros, o necesita permiso escrito o un servicio pago? *Decide si pedimos permiso antes de sumar puertos.*
3. **Uso diario.** ¿Qué tendría que mostrarte a la mañana para que lo abras todos los días, y lo usarías en mi sitio o instalado en tu empresa? *Decide qué construir después, y cuánto importa la instalación en otra cuenta de AWS.*
