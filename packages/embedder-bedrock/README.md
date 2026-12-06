# @attestqa/embedder-bedrock

An [attestqa](https://www.npmjs.com/package/attestqa) embedder plug-in: it turns
text into vectors with **Amazon Titan Text Embeddings v2** on Amazon Bedrock,
authenticated by the AWS credential chain. No API key is stored.

**Status: 0.1.0, ahead of the release that uses it.** No released attestqa
loads an embedder plug-in yet, and 3.0.0 does not either. Until one does,
installing this package changes nothing: document search stays keyword search.

## What it is for

attestqa searches a project's own documents by keyword, with no model and no
key. An embedder adds a second ranking by meaning, which the core merges with
the keyword ranking, and lets a run look up past failures that resemble the
one in front of it. The plug-in only makes the vectors. Storing them, searching
them and merging the rankings are done by attestqa itself.

## Install

```bash
npm i @attestqa/embedder-bedrock
```

## Authentication

Requests are signed with AWS SigV4 using the standard AWS credential chain,
resolved inside the AWS SDK: environment variables, the shared profile named by
`AWS_PROFILE`, the cache written by `aws sso login`, and instance or task
roles. The plug-in stores no key and reads none.

The AWS account needs access to the model `amazon.titan-embed-text-v2:0` in the
region you use (Bedrock console, _Model access_), and the signed-in role needs
`bedrock:InvokeModel`. Set `AWS_REGION` (or `AWS_DEFAULT_REGION`); when unset,
the AWS SDK resolves the region from your environment or profile.

## What it sends to AWS

Each text is sent to Bedrock in its own request, in your AWS account and
region. For document search these are the passages of the documents you named
in `agent.knowledge.paths`, and the search questions. Nothing is sent until a
text is embedded.

## The contract

```ts
import { embedder, createEmbedder } from "@attestqa/embedder-bedrock";

embedder; // "bedrock"

const e = createEmbedder({ dimension: 1024 }); // 256, 512 or 1024 (default)
e.provider; // "bedrock"
e.model; // "amazon.titan-embed-text-v2:0"
e.dimension; // 1024
e.normalised; // true: a dot product of two vectors is their cosine
const vectors = await e.embed(["first text", "second text"]); // Float32Array[], same order
```

`embed` returns a vector for every text or fails; it never returns part of a
batch. It refuses an empty text and a text of more than 50,000 characters
before anything is sent, and does not cut a text to fit. Four requests are in
flight at once (`concurrency`).

## Checking it against your account

The package's tests run offline: the real AWS SDK is pointed at a local server,
so they show the request is built and signed and the response is read, not that
Bedrock accepts it. As of 0.1.0 the plug-in has **not been run against Bedrock
itself**. To check it in your account (one request, a fraction of a cent):

```bash
aws sso login --profile my-company
AWS_PROFILE=my-company AWS_REGION=us-east-1 node -e "import('@attestqa/embedder-bedrock').then(async (m) => { const [v] = await m.createEmbedder().embed(['hello']); console.log(v.length, 'values; first', v[0]); })"
```

It should print `1024 values; first` and a number.
