import { Body, Controller, Post, ValidationPipe } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { configureJsonBodyParser, MAX_JSON_BODY_BYTES } from '../common/http/configure-json-body-parser.js';
import { HttpExceptionFilter } from '../common/http/http-exception.filter.js';
import { BpmnWorkflowCompilerService } from './bpmn-workflow-compiler.service.js';
import { ValidateWorkflowDefinitionDto } from './dto/workflow-definition.dto.js';
import { MAX_BPMN_XML_BYTES, WORKFLOW_BPMN_EXTENSION_NAMESPACE } from './schemas/workflow-definition.schema.js';
import { WorkflowGraphValidatorService } from './workflow-graph-validator.service.js';

@Controller('validate')
class ValidationController {
  @Post()
  validate(@Body() input: ValidateWorkflowDefinitionDto) {
    return new BpmnWorkflowCompilerService(new WorkflowGraphValidatorService()).compile(input.bpmnXml!, []);
  }
}

describe('TC-BPMN-011: BPMN validation through the actual JSON transport', () => {
  let app: NestExpressApplication;
  beforeAll(async () => {
    const module = await Test.createTestingModule({ controllers: [ValidationController] }).compile();
    app = module.createNestApplication<NestExpressApplication>();
    configureJsonBodyParser(app);
    app.useGlobalPipes(new ValidationPipe({ transform: true, whitelist: true, forbidNonWhitelisted: true }));
    app.useGlobalFilters(new HttpExceptionFilter());
    await app.init();
  });
  afterAll(async () => { await app?.close(); });

  it('given valid XML larger than the default 100KB parser limit, when posted, then compile it instead of returning 500', async () => {
    const bpmnXml = `<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" xmlns:wf="${WORKFLOW_BPMN_EXTENSION_NAMESPACE}" id="Definitions"><bpmn:process id="Process"><bpmn:documentation>${'x'.repeat(130_000)}</bpmn:documentation><bpmn:startEvent id="Start"/><bpmn:endEvent id="End" name="Complete"><bpmn:extensionElements><wf:end stepKey="END" endResult="APPROVED"/></bpmn:extensionElements></bpmn:endEvent><bpmn:sequenceFlow id="Flow" sourceRef="Start" targetRef="End"/></bpmn:process></bpmn:definitions>`;
    const response = await request(app.getHttpServer()).post('/validate').send({ bpmnXml }).expect(201);
    expect(response.body).toMatchObject({ valid: true, errors: [] });
  });

  it('given multibyte XML above the byte limit but within the DTO character limit, then return a structured XML size validation error', async () => {
    const bpmnXml = `<!--${'\u1ec7'.repeat(Math.ceil(MAX_BPMN_XML_BYTES / 3))}-->`;
    const response = await request(app.getHttpServer()).post('/validate').send({ bpmnXml }).expect(201);
    expect(response.body).toMatchObject({ valid: false, errors: expect.arrayContaining([expect.objectContaining({ code: 'BPMN_XML_TOO_LARGE' })]) });
  });

  it('given ASCII XML exceeding the DTO character limit, then reject validation with 400', async () => {
    await request(app.getHttpServer()).post('/validate').send({ bpmnXml: 'x'.repeat(MAX_BPMN_XML_BYTES + 1) }).expect(400);
  });

  it('given a payload beyond the bounded JSON transport, then reject with a localized 413 rather than an internal error', async () => {
    const response = await request(app.getHttpServer()).post('/validate').send({ bpmnXml: 'x'.repeat(MAX_JSON_BODY_BYTES + 1) }).expect(413);
    expect(response.body).toMatchObject({ code: 'PAYLOAD_TOO_LARGE', message: 'Dữ liệu yêu cầu vượt quá dung lượng cho phép.' });
  });
});
