export default class Resolver { constructor(){ this.d = {}; } define(n, f){ this.d[n] = f; } getDefinitions(){ return this.d; } }
