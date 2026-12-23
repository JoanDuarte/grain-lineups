# Propuesta: correr la evaluación de la nota semanal en AWS

**La pieza.** Usar Amazon Bedrock, el servicio de AWS para modelos como Claude, como segunda forma de correr `scripts/eval.ts`. Se corre a mano, desde tu computadora. Ves el gasto real en una factura y no usas tu suscripción de Claude.

**Para el examen** (AWS Certified Generative AI Developer - Professional) practicas la tarea 5.1: comparar modelos, medir calidad contra costo y usar un modelo como juez. También practicas permisos y control de gastos.

**Hoy, sin AWS.** Sonnet 5.5 escribe las notas, el código las revisa y Opus 5.5 las juzga. Todo pasa por `claude -p`, y el costo es una estimación.

**Qué cambia.** `scripts/eval.ts` acepta la opción Bedrock, con un paquete nuevo solo para desarrollo. El sitio, la nota publicada y las pruebas de GitHub no cambian. Si cierras AWS, el sitio sigue igual.

**Costo.** Una corrida de 5 notas cuesta unos USD 0,26. Cuatro al mes, cerca de USD 1. **El tope es USD 5 al mes** y lo pone el código: 40 llamadas a Sonnet y 20 a Opus, con 5.000 tokens de respuesta como máximo y el precio global de Bedrock. En el peor caso son unos USD 4,60 antes de impuestos.

## Qué tienes que hacer tú

1. Crea la cuenta de AWS, o usa la que tengas, con un medio de pago y verificación en dos pasos. No pude confirmar si el crédito inicial de USD 100 cubre Claude.
2. Como administrador, envía un mensaje de prueba a cada modelo en la consola de Bedrock. Eso los activa y acepta sus condiciones.
3. Crea un usuario IAM que solo pueda usar esos dos modelos y `aws login`.
4. Crea un presupuesto mensual de USD 5 para toda la cuenta, porque Claude se factura aparte de Bedrock. Pide un aviso a los USD 4 y una acción automática a los USD 5 que le prohíba Bedrock a ese usuario. AWS te pide un rol IAM para esa acción. Es la segunda barrera: sus datos pueden tardar un día.
5. Instala AWS CLI y entra con `aws login`. Así no guardas claves.

**Decisión.** Joan aprobó esta pieza y el tope de USD 5 al mes. Para hacerlo uno por uno, sigue [los pasos](aws-pasos.md).
