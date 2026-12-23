# Propuesta: correr la evaluación de la nota semanal en AWS

**La pieza.** Usar Amazon Bedrock, el servicio de AWS para modelos de IA, para que Amazon Ergo 1.0 escriba las notas de prueba de `scripts/eval.ts`. Así ves cómo se compara con Claude. Se corre a mano, desde tu computadora.

**Para el examen** (AWS Certified Generative AI Developer - Professional) practicas la tarea 5.1: comparar modelos, medir calidad contra costo y usar un modelo como juez. También practicas permisos y control de gastos.

**Hoy, sin AWS.** Sonnet 5.5 escribe las notas, el código las revisa y Opus 5.5 las juzga. Todo pasa por `claude -p`, y el costo es una estimación.

**Por qué Ergo.** AWS todavía no habilita Claude en tu cuenta, y Ergo ya te respondió. Opus 5.5 sigue de juez por `claude -p`, con tu suscripción de Claude. Así ningún modelo se califica a sí mismo.

**Qué cambia.** `scripts/eval.ts` acepta a Ergo como modelo, con un paquete nuevo solo para desarrollo. El sitio, la nota publicada y las pruebas de GitHub no cambian. Si cierras AWS, el sitio sigue igual.

**Costo.** Ergo cuesta USD 1 por millón de tokens de entrada y USD 3 por millón de salida, con el [precio global de AWS](https://docs.aws.amazon.com/bedrock/latest/userguide/model-card-amazon-ergo-1-0.html). Una prueba de 5 notas cuesta como máximo USD 0,85, y lo normal es mucho menos. **El tope es USD 5 al mes**, antes de impuestos, y lo pone el código: cuenta cada llamada por lo máximo que podría costar y se detiene antes de pasarse. Alcanza para unas 90 llamadas.

## Qué tienes que hacer tú

1. Crea la cuenta de AWS, o usa la que tengas, con un medio de pago y verificación en dos pasos.
2. Como administrador, envía un mensaje de prueba a Ergo en la consola de Bedrock.
3. Crea un usuario IAM que solo pueda usar Ergo y `aws login`.
4. Crea un presupuesto mensual de USD 5 para toda la cuenta. Pide un aviso a los USD 4 y una acción automática a los USD 5 que le prohíba Bedrock a ese usuario. AWS te pide un rol IAM para esa acción. Es la segunda barrera: sus datos pueden tardar un día.
5. Instala AWS CLI y entra con `aws login`. Así no guardas claves.

**Decisión.** Joan aprobó esta pieza, el tope de USD 5 al mes y el cambio a Ergo. Que Ergo escriba la nota del sitio sería otra decisión. Para hacerlo uno por uno, sigue [los pasos](aws-pasos.md).
