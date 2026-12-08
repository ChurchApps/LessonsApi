# downloadAttachments (Lambda@Edge)

An origin-response function on the `content.lessons.church` CloudFront distribution. When a URL has `?download=1`, a 200 response gets `Content-Disposition: attachment`, so the browser saves the file instead of opening it.

LessonsApp added `&download=1` to download links in 2021 and stopped in January 2024 (commit `d67b229`, it broke Vimeo links). Older links still on the web may use it.

It is not part of `deploy/template.json` and is deployed by hand in AWS:

1. In **us-east-1** (Lambda@Edge requires it), create a new function on Node.js 26 (`nodejs26.x`) and paste in `index.mjs`. Use the existing function's execution role, or a role trusted by both `lambda.amazonaws.com` and `edgelambda.amazonaws.com`.
2. Publish a version (Lambda@Edge can't use `$LATEST`).
3. In the CloudFront distribution's behavior, replace the origin-response association with the new version's ARN and wait for the deploy to finish.
4. Delete the old function once CloudFront has released its replicas (this can take a few hours).

Tests: `node --test edge/downloadAttachments/index.test.mjs`
