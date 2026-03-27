import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import { configureApp } from './bootstrap';
import {
  AppEnvironment,
  APP_ENVIRONMENT,
} from './common/environment/environment';

async function bootstrap() {
  const app = await NestFactory.create(AppModule);
  configureApp(app);

  const environment = app.get<AppEnvironment>(APP_ENVIRONMENT);
  await app.listen(environment.http.port, environment.http.host);
}

void bootstrap();
