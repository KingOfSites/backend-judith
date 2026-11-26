// O pacote word-extractor (leitura de .doc do Word 97-2003) não traz tipos.
declare module "word-extractor" {
  class Document {
    getBody(): string;
    getHeaders(): string;
    getFooters(): string;
  }
  export default class WordExtractor {
    extract(input: Buffer | string): Promise<Document>;
  }
}
