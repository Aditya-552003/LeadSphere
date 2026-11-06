import {
  Controller,
  Get,
  Post,
  Delete,
  Body,
  Param,
  Query,
  UseGuards,
  HttpCode,
  HttpStatus,
} from '@nestjs/common';
import { DocumentService } from './document.service';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { TenantContext } from '../../common/decorators/tenant-context.decorator';
import { ITenantContext } from '../../common/interfaces/tenant-context.interface';

@Controller('documents')
@UseGuards(JwtAuthGuard)
export class DocumentController {
  constructor(private readonly documentService: DocumentService) {}

  @Get()
  async getDocuments(
    @TenantContext() ctx: ITenantContext,
    @Query('folder') folder?: string,
  ) {
    return this.documentService.getDocuments(ctx.tenantId, folder);
  }

  @Get(':id')
  async getDocumentById(
    @TenantContext() ctx: ITenantContext,
    @Param('id') id: string,
  ) {
    return this.documentService.getDocumentById(ctx.tenantId, id);
  }

  @Post('presigned-upload')
  @HttpCode(HttpStatus.OK)
  async getPresignedUploadUrl(
    @TenantContext() ctx: ITenantContext,
    @Body()
    body: {
      title: string;
      fileName: string;
      mimeType: string;
      fileSize: number;
      folder?: string;
      description?: string;
    },
  ) {
    return this.documentService.getPresignedUploadUrl(
      ctx.tenantId,
      body.title,
      body.fileName,
      body.mimeType,
      body.fileSize,
      body.folder,
      body.description,
      ctx.userId,
    );
  }

  @Get(':id/presigned-download')
  async getPresignedDownloadUrl(
    @TenantContext() ctx: ITenantContext,
    @Param('id') id: string,
  ) {
    return this.documentService.getPresignedDownloadUrl(ctx.tenantId, id);
  }

  @Post(':id/versions')
  @HttpCode(HttpStatus.OK)
  async uploadNewVersion(
    @TenantContext() ctx: ITenantContext,
    @Param('id') id: string,
    @Body() body: { fileName: string; fileSize: number; changeSummary?: string },
  ) {
    return this.documentService.uploadNewVersion(
      ctx.tenantId,
      id,
      ctx.userId,
      body.fileName,
      body.fileSize,
      body.changeSummary,
    );
  }

  @Delete(':id')
  async deleteDocument(
    @TenantContext() ctx: ITenantContext,
    @Param('id') id: string,
  ) {
    return this.documentService.deleteDocument(ctx.tenantId, id);
  }
}
