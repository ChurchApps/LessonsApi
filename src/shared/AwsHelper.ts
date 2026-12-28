import { S3Client, PutObjectCommand, DeleteObjectCommand, CopyObjectCommand, ListObjectsV2Command, type ListObjectsV2CommandOutput } from "@aws-sdk/client-s3";
import { createPresignedPost } from "@aws-sdk/s3-presigned-post";
import { SSMClient, GetParameterCommand } from "@aws-sdk/client-ssm";
import { EnvironmentBase } from "./EnvironmentBase";
import { buildS3UploadPolicy, inferContentTypeFromKey, s3ObjectAcl, type S3ObjectOptions } from "./S3UploadPolicy";

const trimKey = (key: string) => key.startsWith("/") ? key.substring(1) : key;

export class AwsHelper {
  private static ssm: SSMClient;
  private static s3: S3Client;

  /**
   * Pulls from AWS SSM Parameter Store. A burst of cold starts gets throttled by SSM, so retry with
   * backoff, and say which parameter failed when giving up.
   */
  static async readParameter(parameterName: string): Promise<string> {
    const attempts = 4;
    let lastError: Error;
    for (let attempt = 1; attempt <= attempts; attempt++) {
      try {
        this.ssm ??= new SSMClient({ region: process.env.AWS_REGION || "us-east-2" });
        const response = await this.ssm.send(new GetParameterCommand({ Name: parameterName, WithDecryption: true }));
        return response?.Parameter?.Value || "";
      } catch (e) {
        lastError = e as Error;
        // A parameter that does not exist is an answer, not a fault: retrying it only delays the cold start.
        if (lastError?.name === "ParameterNotFound") return "";
        if (attempt < attempts) await new Promise(resolve => setTimeout(resolve, 200 * 2 ** (attempt - 1)));
      }
    }
    console.error(`AwsHelper.readParameter failed for ${parameterName} after ${attempts} attempts: ${lastError?.name || "Error"}: ${lastError?.message || String(lastError)}`);
    return "";
  }

  static getClient() {
    this.s3 ??= new S3Client(process.env.S3_ENDPOINT ? { endpoint: process.env.S3_ENDPOINT, forcePathStyle: true } : {});
    return this.s3;
  }

  static async S3PresignedUrl(key: string, contentType?: string, size?: number, options?: S3ObjectOptions) {
    key = trimKey(key);
    const policy = buildS3UploadPolicy({ key, contentType, size, public: options?.public });
    const { url, fields } = await createPresignedPost(this.getClient(), {
      Bucket: EnvironmentBase.s3Bucket,
      Key: key,
      Conditions: policy.conditions,
      Fields: { "Content-Type": policy.contentType, ...(policy.acl ? { acl: policy.acl } : {}) },
      Expires: 3600
    });
    return { url, fields, key };
  }

  static async S3Upload(key: string, contentType: string, contents: Buffer, options?: S3ObjectOptions) {
    key = trimKey(key);
    const resolvedType = contentType || inferContentTypeFromKey(key);
    const acl = s3ObjectAcl(resolvedType, options);
    await this.getClient().send(new PutObjectCommand({
      Bucket: EnvironmentBase.s3Bucket,
      Key: key,
      Body: contents,
      ContentType: resolvedType || undefined,
      ...(acl ? { ACL: acl } : {})
    }));
  }

  static async S3Remove(key: string) {
    await this.getClient().send(new DeleteObjectCommand({ Bucket: EnvironmentBase.s3Bucket, Key: trimKey(key) }));
  }

  static async S3Rename(oldKey: string, newKey: string, options?: S3ObjectOptions) {
    console.log(`Renaming: ${oldKey} to ${newKey}`);
    newKey = trimKey(newKey);
    const acl = s3ObjectAcl(inferContentTypeFromKey(newKey), options);
    await this.getClient().send(new CopyObjectCommand({
      Bucket: EnvironmentBase.s3Bucket,
      CopySource: `/${EnvironmentBase.s3Bucket}/${trimKey(oldKey)}`,
      Key: newKey,
      ...(acl ? { ACL: acl } : {})
    }));
    await this.S3Remove(oldKey);
  }

  static async S3List(path: string) {
    const result: string[] = [];
    let token: string;
    do {
      const page: ListObjectsV2CommandOutput = await this.getClient().send(new ListObjectsV2Command({ Bucket: EnvironmentBase.s3Bucket, Prefix: path, MaxKeys: 10000, ContinuationToken: token }));
      for (const item of page.Contents || []) if (item.Key !== undefined) result.push(item.Key);
      token = page.NextContinuationToken;
    } while (token);
    return result;
  }
}
