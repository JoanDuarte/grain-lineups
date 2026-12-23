# Pasos para preparar AWS

Haz un paso a la vez y avisa "listo" antes de seguir. No le mandes a nadie claves, contraseñas ni códigos. Ningún paso te pide copiar una clave.

La evaluación no se corre en AWS hasta que confirmes el paso 9. El sitio no usa AWS y sigue funcionando igual.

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

## Paso 12. Crea el permiso para desplegar

Este permiso es para los pasos 2 y 3 [del traslado a AWS](aws-completo.md#los-pasos): la carga diaria y el sitio de prueba. Crearlo no despliega nada y no cuesta nada.

1. Entra con tu usuario administrador. En **IAM**, abre **Policies** y elige **Create policy**.
2. Elige **JSON**, borra lo que hay y pega el texto de abajo.
3. Cambia `NUMERO_DE_CUENTA` por tu número de cuenta en todos los lugares donde aparece.
4. Mira los avisos que muestra AWS debajo del texto. Si hay un error o un aviso de seguridad, no la crees y avísame.
5. Ponle el nombre `grain-lineups-deploy` y créala.

```json
{
	"Version": "2012-10-17",
	"Statement": [
		{
			"Sid": "PlantillaDelProyecto",
			"Effect": "Allow",
			"Action": [
				"cloudformation:CreateChangeSet",
				"cloudformation:DescribeChangeSet",
				"cloudformation:ExecuteChangeSet",
				"cloudformation:DeleteChangeSet",
				"cloudformation:DescribeStacks",
				"cloudformation:DescribeStackEvents",
				"cloudformation:DescribeStackResources",
				"cloudformation:GetTemplate"
			],
			"Resource": "arn:aws:cloudformation:us-east-1:NUMERO_DE_CUENTA:stack/grain-lineups-*/*"
		},
		{
			"Sid": "ConfigurarBuckets",
			"Effect": "Allow",
			"Action": [
				"s3:CreateBucket",
				"s3:ListBucket",
				"s3:GetBucket*",
				"s3:Get*Configuration",
				"s3:PutBucketPublicAccessBlock",
				"s3:PutBucketOwnershipControls",
				"s3:PutBucketTagging",
				"s3:PutBucketVersioning",
				"s3:PutEncryptionConfiguration",
				"s3:PutLifecycleConfiguration"
			],
			"Resource": [
				"arn:aws:s3:::grain-lineups-NUMERO_DE_CUENTA-codigo",
				"arn:aws:s3:::grain-lineups-NUMERO_DE_CUENTA-web"
			]
		},
		{
			"Sid": "SubirCodigoYPagina",
			"Effect": "Allow",
			"Action": ["s3:GetObject", "s3:PutObject", "s3:DeleteObject"],
			"Resource": [
				"arn:aws:s3:::grain-lineups-NUMERO_DE_CUENTA-codigo/*",
				"arn:aws:s3:::grain-lineups-NUMERO_DE_CUENTA-web/*"
			]
		},
		{
			"Sid": "AccesoDeCloudFrontALaPagina",
			"Effect": "Allow",
			"Action": "s3:PutBucketPolicy",
			"Resource": "arn:aws:s3:::grain-lineups-NUMERO_DE_CUENTA-web"
		},
		{
			"Sid": "Funciones",
			"Effect": "Allow",
			"Action": [
				"lambda:CreateFunction",
				"lambda:UpdateFunctionCode",
				"lambda:UpdateFunctionConfiguration",
				"lambda:DeleteFunction",
				"lambda:GetFunction",
				"lambda:GetFunctionCodeSigningConfig",
				"lambda:GetFunctionRecursionConfig",
				"lambda:GetFunctionScalingConfig",
				"lambda:GetRuntimeManagementConfig",
				"lambda:GetPolicy",
				"lambda:PutFunctionConcurrency",
				"lambda:DeleteFunctionConcurrency",
				"lambda:RemovePermission",
				"lambda:TagResource"
			],
			"Resource": "arn:aws:lambda:us-east-1:NUMERO_DE_CUENTA:function:grain-lineups-*"
		},
		{
			"Sid": "SoloApiGatewayLlamaALasFunciones",
			"Effect": "Allow",
			"Action": "lambda:AddPermission",
			"Resource": "arn:aws:lambda:us-east-1:NUMERO_DE_CUENTA:function:grain-lineups-*",
			"Condition": { "StringEquals": { "lambda:Principal": "apigateway.amazonaws.com" } }
		},
		{
			"Sid": "UsarRolesDeFunciones",
			"Effect": "Allow",
			"Action": "iam:PassRole",
			"Resource": [
				"arn:aws:iam::NUMERO_DE_CUENTA:role/grain-lineups-cron",
				"arn:aws:iam::NUMERO_DE_CUENTA:role/grain-lineups-app"
			],
			"Condition": { "StringEquals": { "iam:PassedToService": "lambda.amazonaws.com" } }
		},
		{
			"Sid": "UsarRolDelHorario",
			"Effect": "Allow",
			"Action": "iam:PassRole",
			"Resource": "arn:aws:iam::NUMERO_DE_CUENTA:role/grain-lineups-scheduler",
			"Condition": { "StringEquals": { "iam:PassedToService": "scheduler.amazonaws.com" } }
		},
		{
			"Sid": "Horario",
			"Effect": "Allow",
			"Action": [
				"scheduler:CreateSchedule",
				"scheduler:GetSchedule",
				"scheduler:UpdateSchedule",
				"scheduler:DeleteSchedule"
			],
			"Resource": "arn:aws:scheduler:us-east-1:NUMERO_DE_CUENTA:schedule/default/grain-lineups-*"
		},
		{
			"Sid": "Registros",
			"Effect": "Allow",
			"Action": [
				"logs:CreateLogGroup",
				"logs:PutRetentionPolicy",
				"logs:TagResource",
				"logs:ListTagsForResource",
				"logs:FilterLogEvents"
			],
			"Resource": [
				"arn:aws:logs:us-east-1:NUMERO_DE_CUENTA:log-group:/aws/lambda/grain-lineups-*",
				"arn:aws:logs:us-east-1:NUMERO_DE_CUENTA:log-group:/aws/lambda/grain-lineups-*:*"
			]
		},
		{
			"Sid": "TablaDeSesiones",
			"Effect": "Allow",
			"Action": [
				"dynamodb:CreateTable",
				"dynamodb:UpdateTable",
				"dynamodb:UpdateTimeToLive",
				"dynamodb:Describe*",
				"dynamodb:GetResourcePolicy",
				"dynamodb:ListTagsOfResource",
				"dynamodb:TagResource"
			],
			"Resource": "arn:aws:dynamodb:us-east-1:NUMERO_DE_CUENTA:table/grain-lineups-*"
		},
		{
			"Sid": "ApiHttp",
			"Effect": "Allow",
			"Action": ["apigateway:GET", "apigateway:POST", "apigateway:PUT", "apigateway:PATCH", "apigateway:DELETE"],
			"Resource": ["arn:aws:apigateway:us-east-1::/apis", "arn:aws:apigateway:us-east-1::/apis/*"]
		},
		{
			"Sid": "EtiquetaDeLaApi",
			"Effect": "Allow",
			"Action": "apigateway:PUT",
			"Resource": "arn:aws:apigateway:us-east-1::/tags/*"
		},
		{
			"Sid": "LimitePorPersona",
			"Effect": "Allow",
			"Action": ["wafv2:CreateWebACL", "wafv2:GetWebACL", "wafv2:UpdateWebACL", "wafv2:ListTagsForResource", "wafv2:TagResource"],
			"Resource": "arn:aws:wafv2:us-east-1:NUMERO_DE_CUENTA:global/webacl/grain-lineups-*/*"
		},
		{
			"Sid": "CrearCloudFront",
			"Effect": "Allow",
			"Action": ["cloudfront:CreateDistribution", "cloudfront:TagResource"],
			"Resource": "*",
			"Condition": { "StringEquals": { "aws:RequestTag/proyecto": "grain-lineups" } }
		},
		{
			"Sid": "CambiarSoloEsteCloudFront",
			"Effect": "Allow",
			"Action": [
				"cloudfront:GetDistribution",
				"cloudfront:GetDistributionConfig",
				"cloudfront:UpdateDistribution",
				"cloudfront:CreateInvalidation",
				"cloudfront:ListTagsForResource"
			],
			"Resource": "arn:aws:cloudfront::NUMERO_DE_CUENTA:distribution/*",
			"Condition": { "StringEquals": { "aws:ResourceTag/proyecto": "grain-lineups" } }
		},
		{
			"Sid": "SinRecursoPropio",
			"Effect": "Allow",
			"Action": [
				"cloudformation:ValidateTemplate",
				"cloudfront:CreateOriginAccessControl",
				"cloudfront:GetOriginAccessControl",
				"logs:DescribeLogGroups"
			],
			"Resource": "*"
		}
	]
}
```

**Lo que permite**, solo en `us-east-1` y con nombres que empiezan con `grain-lineups`, salvo lo que se aclara abajo:

- Crear y actualizar la instalación desde la plantilla del repo.
- Subir el código y la página a sus dos buckets.
- Crear y cambiar las funciones, el horario, la tabla de sesiones, la API, CloudFront y el límite de pedidos. También puede borrar las funciones, el horario y la API.
- Leer los registros de las funciones.

**Lo que no permite:**

- Crear o cambiar usuarios, roles o permisos. Solo puede usar tres roles que vas a crear tú: `grain-lineups-cron`, `grain-lineups-app` y `grain-lineups-scheduler`. Sus textos llegan con el PR del paso 2.
- Ver o cambiar la facturación y el presupuesto.
- Tocar el bucket de la base de datos, que también vas a crear tú, ni leer las claves guardadas o las sesiones.
- Borrar la instalación, los buckets, la tabla o CloudFront. Si la primera instalación falla a la mitad, los restos los borras tú.
- Usar Bedrock, comprar un dominio o elegir el plan de CloudFront. Ese plan lo eliges tú en la consola.

**Tres límites que tienes que conocer:**

- **El código manda.** Quien sube el código de una función puede hacer lo mismo que esa función, por ejemplo leer la base. Por eso los tres roles también tienen que ser mínimos.
- **La API no se puede limitar por nombre.** Este permiso alcanza a todas las API HTTP de la cuenta en `us-east-1`. Cuando exista la nuestra, cambiamos `/apis/*` por su número.
- **CloudFront se reconoce por una etiqueta,** `proyecto: grain-lineups`. Este permiso también puede poner esa etiqueta en otra distribución de la cuenta. Cuando exista la nuestra, lo cambiamos por su número.

Lo comparé con la lista oficial de acciones de AWS, pero no lo probé en una cuenta. Puede faltar algún permiso en el primer despliegue. En ese caso se agrega solo ese, con tu sí.

**Listo cuando:** ves `grain-lineups-deploy` en **Policies**, sin errores.

## Paso 13. Crea el usuario para desplegar

Hazlo solo cuando el PR del paso 2 esté aprobado. Hasta entonces nadie lo necesita.

1. En **IAM**, abre **Users** y elige **Create user**. Nombre: `grain-lineups-deploy`.
2. Marca **Enable console access** y guarda la contraseña solo en tu gestor de contraseñas.
3. En permisos, marca dos: `grain-lineups-deploy` y `SignInLocalDevelopmentAccess`.
4. No crees ninguna **Access key**. Actívale MFA.

Para cada despliegue, entras con `aws login --profile grain-lineups-deploy`. Al terminar, sales con `aws logout --profile grain-lineups-deploy`. Mientras la sesión está abierta, cualquier programa de tu computadora puede usarla, también un agente.

**Listo cuando:** el usuario tiene esos dos permisos y ninguna access key.
