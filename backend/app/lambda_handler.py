from mangum import Mangum

from app.main import app

# AWS Lambda entrypoint invoked by API Gateway HTTP API (v2)
handler = Mangum(app, lifespan="off")