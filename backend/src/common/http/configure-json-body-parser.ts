import type { NestExpressApplication } from '@nestjs/platform-express';
import { MAX_BPMN_XML_BYTES } from '../../workflow-definitions/schemas/workflow-definition.schema.js';

export const MAX_JSON_BODY_BYTES = MAX_BPMN_XML_BYTES * 6 + 64 * 1024;

export function configureJsonBodyParser(app: NestExpressApplication): void {
  // JSON escaping can use six bytes per XML character. The compiler enforces
  // the smaller UTF-8 XML limit after parsing the enclosing JSON.
  app.useBodyParser('json', { limit: MAX_JSON_BODY_BYTES });
}
