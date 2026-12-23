# Pasos para preparar AWS

Haz un paso a la vez y avisa "listo" antes de seguir. No le mandes a nadie claves, contraseñas ni códigos. Ningún paso te pide copiar una clave.

La evaluación no se corre en AWS hasta que confirmes el paso 9. El sitio no usa AWS y sigue funcionando igual.

## Paso 1. Entra a tu cuenta de AWS

Si ya tienes una cuenta, entra en <https://console.aws.amazon.com>. Si no, créala en <https://aws.amazon.com> con un medio de pago.

Si te deja elegir plan, no pude confirmar que el plan gratis permita usar Claude. Mira qué dice AWS antes de pasar al plan pago.

**Listo cuando:** ves la consola de AWS.

## Paso 2. Activa la verificación en dos pasos

1. Haz clic en tu nombre, arriba a la derecha, y elige **Security credentials**.
2. En **Multi-factor authentication (MFA)**, elige **Assign MFA device** y sigue las instrucciones.

**Listo cuando:** la lista de MFA muestra tu dispositivo.

## Paso 3. Elige la región

Arriba a la derecha, elige **US East (N. Virginia)**, que es `us-east-1`. Déjala así en todos los pasos.

**Listo cuando:** arriba dice N. Virginia.

## Paso 4. Crea el presupuesto con aviso

Hazlo antes de usar Claude. Así el aviso ya está puesto.

1. Busca **Budgets** y elige **Create budget**.
2. Elige **Customize (advanced)** y después **Cost budget**.
3. Ponle el nombre `grain-lineups-5-usd`. Elige **Monthly**, **Recurring budget** y **Fixed**, con un monto de 5 dólares.
4. Deja todos los servicios de AWS, sin filtros. Claude se factura aparte de Bedrock y un filtro podría dejarlo afuera.
5. En **Advanced options**, si aparece la opción de incluir créditos, quítala. Así el presupuesto cuenta el gasto aunque lo pague un crédito.
6. Agrega un aviso: 80 % del monto, gasto **Actual**, con tu correo.
7. Crea el presupuesto.

**Listo cuando:** ves `grain-lineups-5-usd` en la lista.

## Paso 5. Activa los dos modelos

1. Busca **Amazon Bedrock** y abre **Model catalog**.
2. Abre **Claude Sonnet 5.5** en el playground y envía "hola".
3. Haz lo mismo con **Claude Opus 5.5**.

Con el primer mensaje aceptas las condiciones del modelo. Estos dos mensajes cuestan unos centavos. Si da error de acceso, espera 15 minutos y prueba otra vez.

**Listo cuando:** los dos modelos te respondieron.

## Paso 6. Crea el permiso para la evaluación

1. Copia tu número de cuenta. Está arriba a la derecha y tiene 12 cifras. No es una clave.
2. Busca **IAM**, abre **Policies** y elige **Create policy**.
3. Elige **JSON**, borra lo que hay y pega el texto de abajo.
4. Cambia `NUMERO_DE_CUENTA` por tu número. Aparece cuatro veces.
5. Ponle el nombre `grain-lineups-eval-bedrock` y créala.

```json
{
	"Version": "2012-10-17",
	"Statement": [
		{
			"Sid": "PerfilesGlobales",
			"Effect": "Allow",
			"Action": "bedrock:InvokeModel",
			"Resource": [
				"arn:aws:bedrock:us-east-1:NUMERO_DE_CUENTA:inference-profile/global.anthropic.claude-sonnet-5-5",
				"arn:aws:bedrock:us-east-1:NUMERO_DE_CUENTA:inference-profile/global.anthropic.claude-opus-5-5"
			]
		},
		{
			"Sid": "ModelosSoloPorPerfilGlobal",
			"Effect": "Allow",
			"Action": "bedrock:InvokeModel",
			"Resource": [
				"arn:aws:bedrock:us-east-1::foundation-model/anthropic.claude-sonnet-5-5",
				"arn:aws:bedrock:us-east-1::foundation-model/anthropic.claude-opus-5-5",
				"arn:aws:bedrock:::foundation-model/anthropic.claude-sonnet-5-5",
				"arn:aws:bedrock:::foundation-model/anthropic.claude-opus-5-5"
			],
			"Condition": {
				"StringEquals": {
					"bedrock:InferenceProfileArn": [
						"arn:aws:bedrock:us-east-1:NUMERO_DE_CUENTA:inference-profile/global.anthropic.claude-sonnet-5-5",
						"arn:aws:bedrock:us-east-1:NUMERO_DE_CUENTA:inference-profile/global.anthropic.claude-opus-5-5"
					]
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

Este paso gasta dinero, unos USD 0,26. Hazlo solo después del paso 9.

```sh
EVAL_MAX_CALLS=15 node scripts/eval.ts smoke --bedrock
```

**Listo cuando:** dice cuántas de las 5 notas están bien y cuánto llevas gastado este mes.
