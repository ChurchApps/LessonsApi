// Lambda@Edge origin-response handler for the content.lessons.church CloudFront distribution.
// When a request has ?download=1, a 200 response gets "Content-Disposition: attachment"
// so the browser saves the file instead of opening it. Deployed by hand; see README.md.

export const handler = async (event) => {
  const { request, response } = event.Records[0].cf;
  const params = new URLSearchParams(request.querystring || "");

  if (params.get("download") === "1" && response.status === "200" && !response.headers["content-disposition"]) {
    response.headers["content-disposition"] = [{ key: "Content-Disposition", value: "attachment" }];
  }

  return response;
};
