import { CfcProtocolError } from '../model/errors';

/**
 * Reads the fields of a JSON object of cfc by the types the schema promises. A field that is
 * missing or of another type is a {@link CfcProtocolError} that names it; a field the schema does
 * not describe is never looked at, which is how fields that were added are tolerated.
 */
export class JsonObject {
  private constructor(
    private readonly fields: Record<string, unknown>,
    private readonly where: string,
  ) {}

  static of(value: unknown, where: string): JsonObject {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) {
      throw new CfcProtocolError(`${where} of the cfc output is not an object`);
    }
    return new JsonObject(value as Record<string, unknown>, where);
  }

  has(name: string): boolean {
    return this.fields[name] !== undefined && this.fields[name] !== null;
  }

  string(name: string): string {
    return this.required(name, this.optionalString(name));
  }

  optionalString(name: string): string | undefined {
    return this.typed(name, 'string', (value): value is string => typeof value === 'string');
  }

  number(name: string): number {
    return this.required(name, this.optionalNumber(name));
  }

  optionalNumber(name: string): number | undefined {
    return this.typed(
      name,
      'number',
      (value): value is number => typeof value === 'number' && Number.isFinite(value),
    );
  }

  boolean(name: string): boolean {
    return this.required(
      name,
      this.typed(name, 'boolean', (value): value is boolean => typeof value === 'boolean'),
    );
  }

  object(name: string): JsonObject {
    return this.required(name, this.optionalObject(name));
  }

  optionalObject(name: string): JsonObject | undefined {
    return this.has(name) ? JsonObject.of(this.fields[name], `The field '${name}'`) : undefined;
  }

  strings(name: string): string[] {
    const values = this.array(name);
    if (!values.every((value) => typeof value === 'string')) throw this.wrong(name, 'an array of strings');
    return values;
  }

  objects(name: string): JsonObject[] {
    return this.array(name).map((value) => JsonObject.of(value, `An entry of '${name}'`));
  }

  private array(name: string): unknown[] {
    const value = this.fields[name];
    if (!Array.isArray(value)) throw this.wrong(name, 'an array');
    return value;
  }

  private typed<T>(name: string, type: string, is: (value: unknown) => value is T): T | undefined {
    if (!this.has(name)) return undefined;
    const value = this.fields[name];
    if (!is(value)) throw this.wrong(name, `a ${type}`);
    return value;
  }

  private required<T>(name: string, value: T | undefined): T {
    if (value === undefined)
      throw new CfcProtocolError(`${this.where} of the cfc output lacks the field '${name}'`);
    return value;
  }

  private wrong(name: string, expected: string): CfcProtocolError {
    return new CfcProtocolError(`The field '${name}' of the cfc output is not ${expected}`);
  }
}
