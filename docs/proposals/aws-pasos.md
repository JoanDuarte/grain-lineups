# Pasos para preparar AWS

Haz un paso a la vez y avisa "listo" antes de seguir. No le mandes a nadie claves, contraseñas ni códigos. Ningún paso te pide copiar una clave.

La evaluación no se corre en AWS hasta que confirmes el paso 9. El sitio no usa AWS y sigue funcionando igual. Los pasos 12 a 17 son aparte: ponen la carga diaria también en AWS.

## Paso 1. Entra a tu cuenta de AWS

Si ya tienes una cuenta, entra en <https://console.aws.amazon.com>. Si no, créala en <https://aws.amazon.com> con un medio de pago.

**Listo cuando:** ves la consola de AWS.

## Paso 2. Activa la verificación en dos pasos

1. Haz clic en tu nombre, arriba a la derecha, y elige **Security credentials**.
2. En **Multi-factor authentication (MFA)**, elige **Assign MFA device** y sigue las instrucciones.

**Listo cuando:** la lista de MFA muestra tu dispositivo.

## Paso 3. Elige la región

Arriba a la derecha, elige **US East (N. Virginia)**, que es `us-east-1`. Déjala así en todos los pasos.

**Listo cuando:** arriba dice N. Virginia.

## Paso 4. Crea el presupuesto con aviso

Hazlo antes de usar Ergo. Así el aviso ya está puesto.

1. Busca **Budgets** y elige **Create budget**.
2. Elige **Customize (advanced)** y después **Cost budget**.
3. Ponle el nombre `grain-lineups-5-usd`. Elige **Monthly**, **Recurring budget** y **Fixed**, con un monto de 5 dólares.
4. Deja todos los servicios de AWS, sin filtros. Así no queda ningún gasto afuera.
5. En **Advanced options**, si aparece la opción de incluir créditos, quítala. Así el presupuesto cuenta el gasto aunque lo pague un crédito.
6. Agrega un aviso: 80 % del monto, gasto **Actual**, con tu correo.
7. Crea el presupuesto.

**Listo cuando:** ves `grain-lineups-5-usd` en la lista.

## Paso 5. Prueba Ergo

1. Busca **Amazon Bedrock** y abre **Model catalog**.
2. Abre **Amazon Ergo 1.0** en el playground y envía "hola".

Este mensaje cuesta menos de un centavo. Si ya lo hiciste y te respondió, sigue al paso 6.

**Listo cuando:** Ergo te respondió.

## Paso 6. Crea el permiso para la evaluación

1. Copia tu número de cuenta. Está arriba a la derecha y tiene 12 cifras. No es una clave.
2. Busca **IAM**, abre **Policies** y elige **Create policy**.
3. Elige **JSON**, borra lo que hay y pega el texto de abajo.
4. Cambia `NUMERO_DE_CUENTA` por tu número. Aparece dos veces.
5. Ponle el nombre `grain-lineups-eval-bedrock` y créala.

Si ya creaste esta política con los modelos de Claude, ábrela, elige **Edit**, **JSON**, y cambia todo el texto por este.

```json
{
	"Version": "2012-10-17",
	"Statement": [
		{
			"Sid": "PerfilGlobalDeErgo",
			"Effect": "Allow",
			"Action": "bedrock:InvokeModel",
			"Resource": "arn:aws:bedrock:us-east-1:NUMERO_DE_CUENTA:inference-profile/global.amazon.ergo-1.0"
		},
		{
			"Sid": "ErgoSoloPorPerfilGlobal",
			"Effect": "Allow",
			"Action": "bedrock:InvokeModel",
			"Resource": [
				"arn:aws:bedrock:us-east-1::foundation-model/amazon.ergo-1.0",
				"arn:aws:bedrock:::foundation-model/amazon.ergo-1.0"
			],
			"Condition": {
				"StringEquals": {
					"bedrock:InferenceProfileArn": "arn:aws:bedrock:us-east-1:NUMERO_DE_CUENTA:inference-profile/global.amazon.ergo-1.0"
				}
			}
		}
	]
}
```

**Listo cuando:** ves `grain-lineups-eval-bedrock` en **Policies**.

## Paso 7. Crea el usuario de la evaluación

1. En **IAM**, abre **Users** y elige **Create user**. Nombre: `grain-lineups-eval`.
2. Marca **Enable console access** y crea una contraseña. Si AWS no te muestra esa opción, para aquí y avísame. Guárdala solo en tu gestor de contraseñas.
3. En permisos, elige **Attach policies directly** y marca dos: `grain-lineups-eval-bedrock` y `SignInLocalDevelopmentAccess`.
4. Crea el usuario. No crees ninguna **Access key**.
5. Abre el usuario, entra en **Security credentials** y actívale también MFA.

**Listo cuando:** el usuario tiene esos dos permisos y ninguna access key.

## Paso 8. Agrega el bloqueo automático

Primero crea la política que bloquea. En **IAM**, **Policies**, **Create policy**, **JSON**, pega esto y ponle el nombre `grain-lineups-bloquear-bedrock`:

```json
{
	"Version": "2012-10-17",
	"Statement": [
		{
			"Effect": "Deny",
			"Action": ["bedrock:*", "bedrock-mantle:*"],
			"Resource": "*"
		}
	]
}
```

No se la pongas al usuario. AWS lo hará solo si llegas a los 5 dólares.

Después crea el rol que usa AWS para bloquear:

1. En **IAM**, abre **Roles** y elige **Create role**. Elige **Custom trust policy** y pega esto, con tu número de cuenta en los dos lugares:

```json
{
	"Version": "2012-10-17",
	"Statement": [
		{
			"Effect": "Allow",
			"Principal": { "Service": "budgets.amazonaws.com" },
			"Action": "sts:AssumeRole",
			"Condition": {
				"StringEquals": { "aws:SourceAccount": "NUMERO_DE_CUENTA" },
				"ArnLike": { "aws:SourceArn": "arn:aws:budgets::NUMERO_DE_CUENTA:budget/*" }
			}
		}
	]
}
```

2. Sigue sin marcar permisos. Ponle el nombre `grain-lineups-presupuesto` y créalo.
3. Abre el rol, elige **Add permissions**, **Create inline policy**, **JSON**, y pega esto con tu número de cuenta en los dos lugares. Nombre: `bloquear-eval`.

```json
{
	"Version": "2012-10-17",
	"Statement": [
		{
			"Effect": "Allow",
			"Action": ["iam:AttachUserPolicy", "iam:DetachUserPolicy"],
			"Resource": "arn:aws:iam::NUMERO_DE_CUENTA:user/grain-lineups-eval",
			"Condition": {
				"ArnEquals": {
					"iam:PolicyARN": "arn:aws:iam::NUMERO_DE_CUENTA:policy/grain-lineups-bloquear-bedrock"
				}
			}
		}
	]
}
```

Por último, une todo en el presupuesto:

1. Abre **Budgets**, `grain-lineups-5-usd`, y elige **Edit**.
2. Agrega otro aviso: 100 % del monto, gasto **Actual**, con tu correo.
3. En **Attach actions**, elige **Add action** para ese aviso del 100 %.
4. Elige el rol `grain-lineups-presupuesto` y la acción de política IAM.
5. Elige la política `grain-lineups-bloquear-bedrock` y el usuario `grain-lineups-eval`.
6. En la pregunta de si se ejecuta automáticamente, elige **Yes**. Guarda.

**Listo cuando:** el presupuesto muestra un aviso al 80 % y una acción automática al 100 %.

## Paso 9. Confirma el presupuesto y el tope

Contesta con esta frase si es cierta: "El presupuesto de 5 dólares, el aviso y el bloqueo automático están puestos."

El bloqueo de AWS puede tardar un día, porque sus datos no son inmediatos. Por eso el tope principal está en el código, que cuenta el gasto antes de cada llamada.

**Listo cuando:** enviaste la frase.

## Paso 10. Entra desde tu computadora

1. Instala AWS CLI, versión 2.32.0 o más nueva: <https://docs.aws.amazon.com/cli/latest/userguide/getting-started-install.html>.
2. En la terminal, escribe `aws --version` y mira el número.
3. Escribe `aws login --profile grain-lineups-eval`. Si pide región, escribe `us-east-1`.
4. En el navegador, entra con el usuario `grain-lineups-eval`, no con el principal.
5. Escribe `aws sts get-caller-identity --profile grain-lineups-eval`.

El acceso dura hasta 12 horas. Después repites el punto 3.

**Listo cuando:** la respuesta termina en `user/grain-lineups-eval`.

## Paso 11. Primera corrida

Este paso gasta dinero: USD 0,85 como máximo, y lo normal es mucho menos. Hazlo solo después del paso 9.

El juez es Claude, así que necesitas tener Claude Code abierto con tu cuenta en esa computadora.

```sh
EVAL_MAX_CALLS=15 node scripts/eval.ts smoke --models amazon.ergo-1.0
```

**Listo cuando:** dice cuántas de las 5 notas están bien y cuánto se contó este mes.

## Antes de los pasos 12 a 17

Estos pasos ponen en marcha [la carga diaria en AWS](aws-completo.md#los-pasos). Cloudflare sigue igual, y el sitio no cambia.

- Hazlos cuando el PR esté unido a `main` y la cuenta tenga plan pago.
- Hazlos todos el mismo día, en orden, y no entre las 17:45 y las 18:30 de Argentina. A las 18:00 corre la carga de Cloudflare y a las 18:15 la de AWS.
- Los corres tú, en tu terminal, desde la carpeta del repo. Cada `npm run` que cambia algo muestra la cuenta y el usuario, y espera que escribas "si".

Antes de empezar, actualiza el repo:

```sh
git switch main && git pull && npm ci
```

## Paso 12. Crea la base en AWS

Con tu usuario administrador. En esta guía su perfil se llama `grain-admin`. Si usas otro, cámbialo en los comandos `aws` y agrega `-- --profile NOMBRE` al final de cada `npm run`.

1. Entra:

```sh
aws login --profile grain-admin
```

2. Mira si ya habías creado a mano la política `grain-lineups-deploy`:

```sh
aws iam list-policies --scope Local --query "Policies[?PolicyName=='grain-lineups-deploy'].Arn" --output text --profile grain-admin
```

Si responde con una línea, bórrala en la consola, en **IAM**, **Policies**. Todavía no la usa nadie, y el comando siguiente crea la versión corregida. Si no responde nada, sigue.

3. Crea la base:

```sh
npm run aws:deploy:base
```

Primero le pide a AWS que revise cada permiso. Si AWS encuentra un error o un aviso de seguridad, para sin crear nada. Después crea esto, desde [`aws/base.json`](../../aws/base.json):

| Qué | Para qué |
|---|---|
| Bucket que termina en `-datos` | La base y los originales de MAGyP. Privado. Guarda 30 días las copias anteriores |
| Bucket que termina en `-codigo` | El código de la función. Privado |
| Rol `grain-lineups-cron` | La carga: leer y guardar la base, guardar originales y escribir sus registros |
| Rol `grain-lineups-app` | El sitio del paso 3 del traslado: solo leer la base y escribir sus registros |
| Rol `grain-lineups-scheduler` | El horario: solo llamar a la carga |
| Registros de la carga | Se borran a los 90 días |
| Usuario y política `grain-lineups-deploy` | Desplegar. No puede entrar hasta el paso 13 |

### Qué puede hacer el usuario que despliega

**Lo que permite**, solo en `us-east-1` y con nombres que empiezan con `grain-lineups`, salvo lo que se aclara abajo:

- Crear y actualizar la instalación desde la plantilla del repo.
- Subir el código y la página a sus dos buckets.
- Crear y cambiar las funciones, el horario, la tabla de sesiones, la API, CloudFront y el límite de pedidos. También puede borrar las funciones, el horario y la API.
- Leer los registros de las funciones.

**Lo que no permite:**

- Crear o cambiar usuarios, roles o permisos. Solo puede usar los tres roles de la tabla.
- Ver o cambiar la facturación y el presupuesto.
- Tocar el bucket de la base de datos, ni leer las claves guardadas o las sesiones.
- Borrar la instalación, los buckets, la tabla o CloudFront. Si la primera instalación falla a la mitad, los restos los borras tú.
- Usar Bedrock, comprar un dominio o elegir el plan de CloudFront. Ese plan lo eliges tú en la consola.

**Tres límites que tienes que conocer:**

- **El código manda.** Quien sube el código de una función puede hacer lo mismo que esa función, por ejemplo leer la base. Por eso los tres roles también tienen que ser mínimos.
- **La API no se puede limitar por nombre.** Este permiso alcanza a todas las API HTTP de la cuenta en `us-east-1`. Cuando exista la nuestra, cambiamos `/apis/*` por su número.
- **CloudFront se reconoce por una etiqueta,** `proyecto: grain-lineups`. Este permiso también puede poner esa etiqueta en otra distribución de la cuenta. Cuando exista la nuestra, lo cambiamos por su número.

Comparé los permisos con la lista oficial de acciones de AWS, pero **no están validados en una cuenta**. La primera validación real es la de este paso. Puede faltar algún permiso en el primer despliegue. En ese caso se agrega solo ese, con tu sí.

**Listo cuando:** termina con `Successfully created/updated stack - base-grain-lineups`.

## Paso 13. Dale acceso al usuario que despliega

1. En la consola, abre **IAM**, **Users**, `grain-lineups-deploy`, **Security credentials**.
2. Elige **Enable console access** y guarda la contraseña solo en tu gestor de contraseñas.
3. Actívale MFA. No crees ninguna **Access key**.

**Listo cuando:** el usuario tiene contraseña, MFA y ninguna access key.

## Paso 14. Copia la base

```sh
npm run aws:deploy:db
```

Baja una copia de la base de Cloudflare, la revisa y la sube al bucket de datos. Mientras se baja, el sitio puede tardar en responder. No cambia nada en Cloudflare. Si en AWS ya hay una base, no la pisa y falla.

**Listo cuando:** muestra una tabla con las ediciones de `nabsa`, `magyp` y `magyp_weekly`, y después una respuesta con `ETag`.

## Paso 15. Despliega la carga

```sh
aws login --profile grain-lineups-deploy
npm run aws:deploy
```

En el navegador, entra con el usuario `grain-lineups-deploy`, no con el administrador. El comando sube el código y crea la función y su horario, desde [`aws/carga.json`](../../aws/carga.json): lunes a viernes a las 21:15 UTC, que son las 18:15 de Argentina.

**Listo cuando:** termina con `Successfully created/updated stack - grain-lineups-carga`.

## Paso 16. Haz una corrida de prueba

No esperes al horario para saber si anda. Esta corrida baja 2 o 3 archivos de NABSA.

```sh
aws lambda invoke --function-name grain-lineups-cron --region us-east-1 --profile grain-admin .wrangler/aws/prueba.json
npm run aws:compare
```

Los registros pueden tardar un minuto en aparecer. Si dice "Falló", mándame esa línea. Si dice que no hay ninguna comparación, espera un minuto y repite solo el segundo comando.

Lo que no se pudo probar antes es si NABSA y MAGyP responden a los servidores de AWS. Si alguno los bloquea, no lo disfrazamos: paramos y tú decides.

Al terminar, cierra las dos sesiones. Mientras una está abierta, cualquier programa de tu computadora puede usarla, también un agente.

```sh
aws logout --profile grain-lineups-deploy
aws logout --profile grain-admin
```

**Listo cuando:** la última comparación dice 0 distintas.

## Paso 17. Espera 10 días hábiles iguales

El día que quieras, después de las 18:30 de Argentina:

```sh
aws login --profile grain-lineups-deploy
npm run aws:compare
aws logout --profile grain-lineups-deploy
```

Cada tarde, después de cargar, la función compara sus ediciones con las del sitio. Mira la fecha y también el contenido: si cambia una sola fila, es otra edición. Cada día puede quedar así:

- **Igual.** Los dos lados tienen lo mismo. Si NABSA publica entre las 18:00 y las 18:15, AWS la tiene primero. Queda pendiente y se decide al día siguiente.
- **Distinta.** Apareció una diferencia nueva. La cuenta vuelve a cero.
- **Sin comparación.** La carga falló o no corrió. La cuenta también vuelve a cero.

**Listo cuando:** dice "Listo: se puede pedir el sí para el paso 3". Necesita 10 días hábiles seguidos y ninguna diferencia abierta.

## Para frenar o deshacer la carga

**Frenar.** En la consola, abre **EventBridge**, **Schedules**, `grain-lineups-cron`, y elige **Disable**.

**Borrar la función y el horario.** También sirve si el paso 15 falló a la mitad y no deja repetirlo:

```sh
aws cloudformation delete-stack --stack-name grain-lineups-carga --region us-east-1 --profile grain-admin
```

**Borrar la base.** Primero borra la función. Después quítale la contraseña y el MFA al usuario `grain-lineups-deploy`, y corre:

```sh
aws cloudformation delete-stack --stack-name base-grain-lineups --region us-east-1 --profile grain-admin
```

Los dos buckets quedan, para no perder datos por error. Si los quieres borrar, vacíalos y bórralos en **S3**. Si el paso 12 falló a la mitad, este mismo comando limpia los restos y después puedes repetirlo.

Nada de esto cambia Cloudflare.
