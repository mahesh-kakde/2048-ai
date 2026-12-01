const PROB_THRESHOLD = 0.0001;

// deterministic splitmix64 prng for 64-bit zobrist table generation
let prng_seed = 0x853c49e6748fea9bn;
function splitmix64() {
  prng_seed = (prng_seed + 0x9e3779b97f4a7c15n) & 0xFFFFFFFFFFFFFFFFn;
  let z = prng_seed;
  z = (z ^ (z >> 30n)) * 0xbf58476d1ce4e5b9n & 0xFFFFFFFFFFFFFFFFn;
  z = (z ^ (z >> 27n)) * 0x94d049bb133111ebn & 0xFFFFFFFFFFFFFFFFn;
  return (z ^ (z >> 31n)) & 0xFFFFFFFFFFFFFFFFn;
}

const MAX_ZOBRIST_EXP = 32;

// 16 cells x 32 tile exponent values (0..31)
const ZOBRIST_TABLE = [];
for (let pos = 0; pos < 16; pos++) {
  const row = [];
  for (let exp = 0; exp < MAX_ZOBRIST_EXP; exp++) {
    row.push(splitmix64());
  }
  ZOBRIST_TABLE.push(row);
}

function compute_zobrist_hash(board) {
  let h = 0n;
  let idx = 0;
  for (let r = 0; r < 4; r++) {
    for (let c = 0; c < 4; c++) {
      const v = board[r][c];
      let exp = v > 0 ? Math.round(Math.log2(v)) : 0;
      if (exp < 0) exp = 0;
      if (exp >= MAX_ZOBRIST_EXP) exp = MAX_ZOBRIST_EXP - 1;
      h ^= ZOBRIST_TABLE[idx][exp];
      idx++;
    }
  }
  return h;
}

// 131,072 entries (2^17) direct-mapped transposition table
const TT_SIZE = 131072;
const TT_MASK = 131071n;

const tt_keys = new BigUint64Array(TT_SIZE);
const tt_depths = new Int8Array(TT_SIZE);
const tt_values = new Float64Array(TT_SIZE);
const tt_probs = new Float32Array(TT_SIZE);
const tt_age = new Uint8Array(TT_SIZE);

let current_search_age = 0;
let tt_hits_count = 0;
let nodes_evaluated = 0;
let last_move_time_ms = 0;
let last_search_depth = 3;

let last_directional_telemetry = {
  up: null,
  right: null,
  down: null,
  left: null,
  best_dir: -1,
  raw: [null, null, null, null]
};

const EMBEDDED_WASM_B64 = "AGFzbQEAAAABQAtgAAF/YAF/AXxgAX8Bf2ACf38Bf2AEf39/fwF/YAN/f3wBfGAAAXxgAn5/AX9gAn9/AXxgA39/fwF/YAJ/fwADFxYAAQACAwEEBQYHCAkCAQAAAAMDBQoCBAUBcAEBAQUDAQBhBgkBfwFBgIDAAAsH6AENBm1lbW9yeQIACXdhc21faW5pdAAAEndhc21fZ2V0X2JvYXJkX3B0cgACD3dhc21fc2VhcmNoX2J1ZgADEXdhc21fZXZhbHVhdGVfYnVmAAgLd2FzbV9zZWFyY2gACRN3YXNtX2V2YWx1YXRlX2JvYXJkAAoRd2FzbV9zZWFyY2hfcGFydHMACxF3YXNtX2lzX2Rpcl92YWxpZAAMEHdhc21fZ2V0X2Rpcl92YWwADQ53YXNtX2dldF9ub2RlcwAOEHdhc21fZ2V0X3R0X2hpdHMADxF3YXNtX2dldF9iZXN0X2RpcgAQCo5lFoIKBAh/AXwBfwN+I4CAgIAAQSBrIgAkgICAgAAgAEEQakEEciEBQQAhAgNAIAJBA3QiAyACQQx0QYCAgPgAcSACQQ9xIgRyIAJBCHRBgIA8cSIFciACQQR0QYAecSIGchCBgICAADkD4IDAgAACQAJAIAQNACAAQRBqIQRBACEHDAELIAAgBDYCEEEBIQcgASEECwJAIAZFDQAgBCAGQQh2NgIAIAdBAWohBwsCQCAFRQ0AIABBEGogB0ECdHIgBUEQdjYCACAHQQFqIQcLAkACQAJAIAJBDHYiBEUNACAAQRBqIAdBAnRqIAQ2AgAgAEIANwMIIABCADcDACAHQQFqIQcMAQsgAEIANwMIIABCADcDACAHDQBBACEERAAAAAAAAAAAIQgMAQtEAAAAAAAAAAAhCEEAIQQgACEFA0AgAEEQaiAEQQJ0aigCACEGAkACQCAEQQFqIgkgB04NACAGIABBEGogCUECdGooAgBHDQAgBSAGQf4BIAZB/gFIG0EBaiIJNgIAIAhCASAJrYa6oCAIIAZBNEgbIQggBEECaiEEDAELIAUgBjYCACAJIQQLIAVBBGohBSAEIAdIDQALIAAoAgRBCHQgACgCAHIgACgCCEEQdHIgACgCDEEYdHIhBAsgAyAIOQPggPCAACACQQJ0IAQ2AuCA4IAAIAJBAWoiAkGAgARHDQALQQAhBEHggJCBACEFQeCAoIEAIQYDQCAGIARBBHRBgB5xIARBDHRyIARBBHZB8AFxciAEQYDgA3FBDHZyQf//A3EiCUEDdCsD4IDwgAA5AwAgBSAJQQJ0KALggOCAACIJQf+B/AdxQQh4IAlBGHhB/4H8B3FyNgIAIAZBCGohBiAFQQRqIQUgBEEBaiIEQYCABEcNAAtCm9W/pOe8kp6FfyEKQQAhCUHggMCBACEGA0BBACEEA0AgBiAEaiIFQQhqIAoiC0Kq8NP0r+68tzx8IgpCHoggCoVCucuT59Htkay/f34iDEIbiCAMhULro8SZsbeS6JR/fiIMQh+IIAyFNwMAIAUgC0KV+Kn6l7fem55/fCILQh6IIAuFQrnLk+fR7ZGsv39+IgtCG4ggC4VC66PEmbG3kuiUf34iC0IfiCALhTcDACAEQRBqIgRBgAJHDQALIAZBgAJqIQYgCUEBaiIJQRBHDQALQYCAwH4hBANAIARBvKGAgwBqQQA7AQAgBEG4oYCDAGpBADYCACAEQbChgIMAakIANwMAIARBqKGAgwBqQgA3AwAgBEGkoYCDAGpBADsBACAEQaChgIMAakEANgIAIARBmKGAgwBqQgA3AwAgBEGQoYCDAGpCADcDACAEQYyhgIMAakEAOwEAIARBiKGAgwBqQQA2AgAgBEGAoYCDAGpCADcDACAEQfiggIMAakIANwMAIARB9KCAgwBqQQA7AQAgBEHwoICDAGpBADYCACAEQeiggIMAakIANwMAIARB4KCAgwBqQgA3AwAgBEHgAGoiBA0AC0EAQuqZgs2Ty8+URjcDgKGAgwBBAEIANwPwoICDAEEAQuqZgs2Ty8+URjcDiKGAgwBBAELqmYLNk8vPlEY3A5ChgIMAQQBCADcD+KCAgwBBAELqmYLNk8vPlEY3A5ihgIMAQQBBAToAoKGAgwBBAEEANgLkoICDAEEAQQA6AOCggIMAQQBBADYC6KCAgwAgAEEgaiSAgICAAEEBC8gDAwJ8AX8DfEQAAAAAAAAAACEBRAAAAAAAAAAAIQICQCAAQf8BcSIDRQ0AIAO4IQQCQCADQTJJDQAgBEQAAAAAAAAQQ6IhAgwBCyAEQgEgA62GuqIhAgsCQCAAQQh2Qf8BcSIDRQ0AIAO4IQECQCADQTJJDQAgAUQAAAAAAAAQQ6IhAQwBCyABQgEgA62GuqIhAQtEAAAAAAAAAAAhBUQAAAAAAAAAACEEAkAgAEEQdkH/AXEiA0UNACADuCEEAkAgA0EySQ0AIAREAAAAAAAAEEOiIQQMAQsgBEIBIAOthrqiIQQLAkAgAEEYdiIDRQ0AIAO4IQUCQCAAQYCAgJADSQ0AIAVEAAAAAAAAEEOiIQUMAQsgBUIBIAOthrqiIQULIAQgASACIAIgAiABoCACIAGhRAAAAAAAAChAoiACIAFmG6AiBqAgBiACIAFhGyAGIAJEAAAAAAAAAABkGyABIASgIAEgBKFEAAAAAAAAKECiIAEgBGYboCICoCACIAEgBGEbIAIgAUQAAAAAAAAAAGQbIAQgBaAgBCAFoUQAAAAAAAAoQKIgBCAFZhugIgGgIAEgBCAFYRsgASAERAAAAAAAAAAAZBsLCABBsKGAgwALXgIBfwJ+I4CAgIAAQSBrIgEkgICAgAAgAUEAKQOwoYCDACICNwMQIAFBACkDuKGAgwAiAzcDGCABIAI3AwAgASADNwMIIAEgABCEgICAACEAIAFBIGokgICAgAAgAAuADxABfwJ+AX8CfgN/AX4BfwF+AX8BfgF/AX4IfwR+A3wDfyOAgICAAEGgAWsiAiSAgICAAAJAQQAtAKChgIMADQAQgICAgAAaC0EAQQAtAOCggIMAQQFqOgDgoICDAEEAQQA2AuiggIMAQQBBADYC5KCAgwACQAJAIAApAwgiA0I4iCIEpyIFIAApAwAiBkI4iCIHpyIIIANCMIinQf8BcSIJIAZCMIinQf8BcSIKIANCKIgiC6dB/wFxIgwgBkIoiCINp0H/AXEiDiADQiCIIg+nQf8BcSIQIAZCIIgiEadB/wFxIhIgA6ciAEEYdiITIAanIhRBGHYiFSAAQRB2Qf8BcSIWIBRBEHZB/wFxIhcgAEEIdkH/AXEiGCAUQQh2Qf8BcSIZIABB/wFxIgAgFEH/AXEiFCAAIBRLGyIAIBkgAEsbIgAgGCAASxsiACAXIABLGyIAIBYgAEsbIgAgFSAASxsiACATIABLGyIAIBIgAEsbIgAgECAASxsiACAOIABLGyIAIAwgAEsbIgAgCiAASxsiACAJIABLGyIAIAggAEsbIgAgBSAASxsiAEEFSw0AQQAhAAwBCyAPQjiGIA9CgP4Dg0IohoQgDyADQiCGIhqEIg9CgID8B4NCGIYgD0KAgID4D4NCCIaEhCADQhiGQoCAgPgPgyADQgiGQoCA/AeDhCADQgiIIhtCgP4DgyAaQjiIhISEIRogEUI4hiARQoD+A4NCKIaEIBEgBkIghiIchCIRQoCA/AeDQhiGIBFCgICA+A+DQgiGhIQgBkIYhkKAgID4D4MgBkIIhkKAgPwHg4QgBkIIiCIdQoD+A4MgHEI4iISEhCEcAkACQAJAAkACQAJAAkAgBSAQIBUgFCAVIBRLGyIIIBAgCEsbIgkgBSAJSxsiCiAARyIMDQBE6oygOVk+KcYhHkEAIQBBACEIAkAgFCAKRyIUDQAgAiADNwOYASACIAY3A5ABIAIgBjcDWCACIAM3A2BBASEIIAJB2ABqEIWAgIAAIR4LIBUgCkcNAgwBCyACIAM3A5gBIAIgBjcDkAEgAiAGNwNoIAIgAzcDcEEAIRQgAkHoAGoQhYCAgAAhHgsgAiAaNwOYASACIBw3A5ABIAIgHDcDSCACIBo3A1AgAkHIAGoQhYCAgAAiHyAeIBQgHyAeZHIiABshHkEBIQggDA0BCyAQIApHDQELIAIgETcDmAEgAiAPNwOQASACIA83AzggAiARNwNAIAJBOGoQhYCAgAAiHyAeIAhFIB8gHmRyIhQbIR5BAiAAIBQbIQBBASEIIAwNAQsgCSAFSw0BCyACIAZCOIYgBkKA/gODQiiGhCAGQoCA/AeDQhiGIAZCgICA+A+DQgiGhIQgHUKAgID4D4MgBkIYiEKAgPwHg4QgDUKA/gODIAeEhIQiBzcDmAEgAiADQjiGIANCgP4Dg0IohoQgA0KAgPwHg0IYhiADQoCAgPgPg0IIhoSEIBtCgICA+A+DIANCGIhCgID8B4OEIAtCgP4DgyAEhISEIgQ3A5ABIAIgBDcDKCACIAc3AzAgAkEoahCFgICAACEfAkAgCEUNACAfIB5kRQ0BC0EDIQAgBCEGIAchAwwBCwJAAkAgAA4DAgABAgsgHCEGIBohAwwBCyAPIQYgESEDC0EAQX82AtCAwIAAIAIgBjcDkAEgAiADNwOYASABQX9qIRUgAEEEdEGAgMCAAGohEETqjKA5WT4pxiEgQXAhFCAGpyIAQf8BcSIIQQZJIQEgCCADQjiIpyIJIAZCOIinIgogA0IwiKdB/wFxIgwgBkIwiKdB/wFxIg4gA0IoiKdB/wFxIhIgBkIoiKdB/wFxIhMgA0IgiKdB/wFxIhYgBkIgiKdB/wFxIhcgA6ciBUEYdiIYIABBGHYiGSAFQRB2Qf8BcSIhIABBEHZB/wFxIiIgBUEIdkH/AXEiIyAAQQh2Qf8BcSIAIAVB/wFxIgUgCCAFIAhLGyIFIAAgBUsbIgAgIyAASxsiACAiIABLGyIAICEgAEsbIgAgGSAASxsiACAYIABLGyIAIBcgAEsbIgAgFiAASxsiACATIABLGyIAIBIgAEsbIgAgDiAASxsiACAMIABLGyIAIAogAEsbIgAgCSAASxtGIQkDQCACIAIpA5ABNwMYIAIgAikDmAE3AyAgECAUQdCAwIAAaigCACIFQQJ0aigCACEAAkACQCACQRhqIAUgAkGAAWogAkH4AGoQhoCAgAANACAAQQN0QYChgIMAakLqmYLNk8vPlEY3AwAgAEECdEHwoICDAGpBADYCAAwBCwJAAkAgAQ0AIAItAIABIAhPDQBEAAAAIF+gAsIhHiAJDQELRAAAAAAAAAAAIR4LIAIgAikDiAE3AxAgAiACKQOAATcDCCACQQhqIBVEAAAAAAAA8D8Qh4CAgAAhHyAAQQJ0QfCggIMAakEBNgIAIABBA3RBgKGAgwBqIB4gH6AiHjkDACAeICBkRQ0AQQAgADYC0IDAgAAgHiEgCyAUQQRqIhQNAAtBACgC0IDAgAAhACACQaABaiSAgICAACAAC+8HCwt+AX8BfAF/AXwCfwF8An8BfAF/BHwgACkDCCIBQiCIIQIgACkDACIDQiiIIQQgA0IQiCEFIANCIIgiBkKA/gODIQcgA0IIiEL/AYMhCCABQgiGIQkgA0IYiEKA/gODIANC/wGDhCEKIAFCEIZCgID8B4MhCyAGpyEAAkACQCADpyIMQfDhw4d/cQ0AIAxBBHZB8AFxIAxBD3FyQQN0IAxBBXZBgPABcXIgDEEJdkGAgB5xcisD4IDAgAAhDQwBCyAMEIGAgIAAIQ0LIAGnIQ4gA0IwiCEDIARCgP4DgyEEIAVC/wGDIQUgCCAHhCEGIAlCgID8B4MhByABQhCIIQggCiALhCEJIAJCGIYhCgJAAkAgAEHw4cOHf3ENACAAQQR2QfABcSAAQQ9xckEDdCAAQQV2QYDwAXFyIABBCXZBgIAecXIrA+CAwIAAIQ8MAQsgABCBgICAACEPCyAOQQh2IRAgA6chESACpyEAIAUgBIQhAyABQoCA/AeDIQIgAUIYiCEBIAYgB4QhBCAIQoCAgPgPgyEFIAkgCoQhBgJAAkAgDkHw4cOHf3ENACAOQQR2QfABcSAOQQ9xciAQQYAecXJBA3QgDkEJdkGAgB5xcisD4IDAgAAhEgwBCyAOEIGAgIAAIRILIBBBgID8B3EhEyARQYD+A3EhFCADIAKEIQMgAUKAgID4D4MhASAEIAWEIQIgBqchEAJAAkAgAEHw4cOHf3ENACAAQQR2QfABcSAAQQ9xckEDdCAAQQV2QYDwAXFyIABBCXZBgIAecXIrA+CAwIAAIRUMAQsgABCBgICAACEVCyAUIBNyIRQgAEGAgIB4cSEWIAMgAYQhAyACpyETAkACQCAQQfDhw4d/cQ0AIBBBBHZB8AFxIBBBD3FyQQN0IBBBBXZBgPABcXIgEEEJdkGAgB5xcisD4IDAgAAhFwwBCyAQEIGAgIAAIRcLIBQgFnIhECAMQRh2IRQgA6chDAJAAkAgE0Hw4cOHf3ENACATQQR2QfABcSATQQ9xckEDdCATQQV2QYDwAXFyIBNBCXZBgIAecXIrA+CAwIAAIRgMAQsgExCBgICAACEYCyAQIBRyIRACQAJAIAxB8OHDh39xDQAgDEEEdkHwAXEgDEEPcXJBA3QgDEEFdkGA8AFxciAMQQl2QYCAHnFyKwPggMCAACEZDAELIAwQgYCAgAAhGQsCQAJAIBBB8OHDh39xDQAgEUEEdkHwAXEgFEEPcXJBA3QgDkENdkGA8AFxciAAQQl2QYCAHnFyKwPggMCAACEaDAELIBAQgYCAgAAhGgsgDSAPoCASoCAVoCAXoCAYoCAZoCAaoAuJCwMCfwd+A38jgICAgABBIGsiBCSAgICAAEEAIQUCQAJAAkACQAJAAkAgAQ4EAgEDAAULIAApAwghBiAAKQMAIgenIARBGGoQkYCAgAAhBSAHQiCIpyAEQRBqEJGAgIAAIQAgBqcgBEEIahCRgICAACEBIAZCIIinIAQQkYCAgACtQiCGIAGthCEIAkAgByAArUIghiAFrYQiCVINAEEAIQUgCCAGUQ0FCyACIAg3AwggAiAJNwMAIAMgBCsDGCAEKwMQoCAEKwMIoCAEKwMAoDkDAAwDCyAAKQMIIQYgACkDACIHpyAEQRhqEJKAgIAAIQUgB0IgiKcgBEEQahCSgICAACEAIAanIARBCGoQkoCAgAAhASAGQiCIpyAEEJKAgIAArUIghiABrYQhCAJAIAcgAK1CIIYgBa2EIglSDQBBACEFIAggBlENBAsgAiAINwMIIAIgCTcDACADIAQrAxggBCsDEKAgBCsDCKAgBCsDAKA5AwAMAgsgACkDACIGQhiIQoD+A4MgBkL/AYOEIAApAwgiB0IQhkKAgPwHg4QgB0IIiEKAgID4D4OEIgqnIARBGGoQkYCAgAAhACAGQgiIQv8BgyAGQiCIQoD+A4OEIAdCCIZCgID8B4OEIAdCEIhCgICA+A+DhCILpyAEQRBqEJGAgIAAIQEgBkIQiEL/AYMgBkIoiEKA/gODhCAHQoCA/AeDhCAHQhiIQoCAgPgPg4QiDKcgBEEIahCRgICAACENIAZCMIinQYD+A3EgBqdBGHZyIAenQQh2QYCA/AdxciAHQiCIp0GAgIB4cXIiDiAEEJGAgIAAIg+tIQYgDa0hBwJAIAGtIghCIIYgAK0iCYQgCiALQiCGhFINACAGQiCGIAeEIA6tQiCGIAyEUQ0DCyADIAQrAxggBCsDEKAgBCsDCKAgBCsDAKA5AwAgAiAIQgiIQoD+A4MgCUIQiEL/AYOEIAdCgID8B4OEIAZCCIZCgICA+A+DhCABQRB2QYD+A3EgAEEYdnIgDUEIdkGAgPwHcXIgD0GAgIB4cXKtQiCGhDcDCCACIAhCCIZCgP4DgyAJQv8Bg4QgB0IQhkKAgPwHg4QgBkIYhkKAgID4D4OEIAlCCIhC/wGDIAhCgP4Dg4QgB0IIhkKAgPwHg4QgBkIQhkKAgID4D4OEQiCGhDcDAAwBCyAAKQMAIgZCGIhCgP4DgyAGQv8Bg4QgACkDCCIHQhCGQoCA/AeDhCAHQgiIQoCAgPgPg4QiCqcgBEEYahCSgICAACEAIAZCCIhC/wGDIAZCIIhCgP4Dg4QgB0IIhkKAgPwHg4QgB0IQiEKAgID4D4OEIgunIARBEGoQkoCAgAAhASAGQhCIQv8BgyAGQiiIQoD+A4OEIAdCgID8B4OEIAdCGIhCgICA+A+DhCIMpyAEQQhqEJKAgIAAIQ0gBkIwiKdBgP4DcSAGp0EYdnIgB6dBCHZBgID8B3FyIAdCIIinQYCAgHhxciIOIAQQkoCAgAAiD60hBiANrSEHAkAgAa0iCEIghiAArSIJhCAKIAtCIIaEUg0AIAZCIIYgB4QgDq1CIIYgDIRRDQILIAMgBCsDGCAEKwMQoCAEKwMIoCAEKwMAoDkDACACIAhCCIhCgP4DgyAJQhCIQv8Bg4QgB0KAgPwHg4QgBkIIhkKAgID4D4OEIAFBEHZBgP4DcSAAQRh2ciANQQh2QYCA/AdxciAPQYCAgHhxcq1CIIaENwMIIAIgCEIIhkKA/gODIAlC/wGDhCAHQhCGQoCA/AeDhCAGQhiGQoCAgPgPg4QgCUIIiEL/AYMgCEKA/gODhCAHQgiGQoCA/AeDhCAGQhCGQoCAgPgPg4RCIIaENwMAC0EBIQULIARBIGokgICAgAAgBQvjCQcBfwF+An8BfgN8An8CfiOAgICAAEGQAWsiAySAgICAAAJAAkAgACkDACIEQv8Bg0IAUQ0AQQAhBSADQdAAaiEGDAELIANBADYCUCADQdAAakEEciEGQQEhBQsCQCAEQoD+A4NCAFINACAGQQE2AgAgBUEBaiEFCwJAIARCgID8B4NCAFINACADQdAAaiAFQQJ0ckECNgIAIAVBAWohBQsCQCAEQoCAgPgPg0IAUg0AIANB0ABqIAVBAnRqQQM2AgAgBUEBaiEFCwJAIARCgICAgPAfg0IAUg0AIANB0ABqIAVBAnRqQQQ2AgAgBUEBaiEFCwJAIARCgICAgIDgP4NCAFINACADQdAAaiAFQQJ0akEFNgIAIAVBAWohBQsCQCAEQoCAgICAgMD/AINCAFINACADQdAAaiAFQQJ0akEGNgIAIAVBAWohBQsgACkDCCEHAkAgBEL//////////wBWDQAgA0HQAGogBUECdGpBBzYCACAFQQFqIQULAkAgB0L/AYNCAFINACADQdAAaiAFQQJ0akEINgIAIAVBAWohBQsCQCAHQoD+A4NCAFINACADQdAAaiAFQQJ0akEJNgIAIAVBAWohBQsCQCAHQoCA/AeDQgBSDQAgA0HQAGogBUECdGpBCjYCACAFQQFqIQULAkAgB0KAgID4D4NCAFINACADQdAAaiAFQQJ0akELNgIAIAVBAWohBQsCQCAHQoCAgIDwH4NCAFINACADQdAAaiAFQQJ0akEMNgIAIAVBAWohBQsCQCAHQoCAgICA4D+DQgBSDQAgA0HQAGogBUECdGpBDTYCACAFQQFqIQULAkAgB0KAgICAgIDA/wCDQgBSDQAgA0HQAGogBUECdGpBDjYCACAFQQFqIQULAkACQAJAIAdC//////////8AVg0AIANB0ABqIAVBAnRqQQ82AgAgBUEBaiEFDAELIAUNAEEAQQAoAuSggIMAQQFqNgLkoICDACADIAApAwA3AzAgAyAAKQMINwM4IANBMGoQhYCAgAAhAgwBCyACIAW4oyICRJqZmZmZmbk/oiEIIAJEzczMzMzM7D+iIQlEAAAAAAAAAAAhCiADQdAAaiEGRAAAAAAAAAAAIQIDQCAGKAIAIQsCQCAJRC1DHOviNho/ZkUNACALQQN0IQwCQAJAIAtBB0oNAEIBIAythiAEhCENIAchDgwBC0IBIAxBQGqthiAHhCEOIAQhDQsgAyAONwNIIAMgDTcDQCADIA03AyAgAyAONwMoIAJEzczMzMzM7D+gIQIgA0EgaiABIAkQk4CAgABEzczMzMzM7D+iIAqgIQoLAkAgCEQtQxzr4jYaP2ZFDQAgC0EDdCEMAkACQCALQQdKDQBCAiAMrYYgBIQhDSAHIQ4MAQtCAiAMQUBqrYYgB4QhDiAEIQ0LIAMgDjcDSCADIA03A0AgAyANNwMQIAMgDjcDGCACRJqZmZmZmbk/oCECIANBEGogASAIEJOAgIAARJqZmZmZmbk/oiAKoCEKCyAGQQRqIQYgBUF/aiIFDQALAkAgAkQAAAAAAAAAAGRFDQAgCiACoyECDAELQQBBACgC5KCAgwBBAWo2AuSggIMAIAMgACkDADcDACADIAApAwg3AwggAxCFgICAACECCyADQZABaiSAgICAACACC3MDAX8CfgF8I4CAgIAAQSBrIgAkgICAgAACQEEALQCgoYCDAA0AEICAgIAAGgsgAEEAKQOwoYCDACIBNwMQIABBACkDuKGAgwAiAjcDGCAAIAE3AwAgACACNwMIIAAQhYCAgAAhAyAAQSBqJICAgIAAIAMLmQICAX8BfiOAgICAAEEgayICJICAgIAAIAIgAEIgiEIPgyAAQhyIQoAeg4QgAEIYiEKAgDyDhCAAQhSIQoCAgPgAg4QgAEIQiEKAgICA8AGDhCAAQgyIQoCAgICA4AODhCAAQgiIQoCAgICAgMAHg4QgAEIEiEKAgICAgICAgA+DhCIDNwMYIAIgAEIEhkKAHoMgAEIPg4QgAEIIhkKAgDyDhCAAQgyGQoCAgPgAg4QgAEIQhkKAgICA8AGDhCAAQhSGQoCAgICA4AODhCAAQhiGQoCAgICAgMAHg4QgAEIchkKAgICAgICAgA+DhCIANwMQIAIgADcDACACIAM3AwggAiABEISAgIAAIQEgAkEgaiSAgICAACABC7ECAwF/An4BfCOAgICAAEEgayICJICAgIAAAkBBAC0AoKGAgwANABCAgICAABoLIAIgAa0iA0IEhkKAHoMgA0IPg4QgA0IIhkKAgDyDhCADQgyGQoCAgPgAg4QgA0IQhkKAgICA8AGDhCADQhSGQoCAgICA4AODhCADQhiGQoCAgICAgMAHg4QgA0IchkKAgICAgICAgA+DhCIENwMYIAIgAK0iA0IEhkKAHoMgA0IPg4QgA0IIhkKAgDyDhCADQgyGQoCAgPgAg4QgA0IQhkKAgICA8AGDhCADQhSGQoCAgICA4AODhCADQhiGQoCAgICAgMAHg4QgA0IchkKAgICAgICAgA+DhCIDNwMQIAIgAzcDACACIAQ3AwggAhCFgICAACEFIAJBIGokgICAgAAgBQucAgIBfwJ+I4CAgIAAQSBrIgMkgICAgAAgAyABrSIEQgSGQoAegyAEQg+DhCAEQgiGQoCAPIOEIARCDIZCgICA+ACDhCAEQhCGQoCAgIDwAYOEIARCFIZCgICAgIDgA4OEIARCGIZCgICAgICAwAeDhCAEQhyGQoCAgICAgICAD4OEIgU3AxggAyAArSIEQgSGQoAegyAEQg+DhCAEQgiGQoCAPIOEIARCDIZCgICA+ACDhCAEQhCGQoCAgIDwAYOEIARCFIZCgICAgIDgA4OEIARCGIZCgICAgICAwAeDhCAEQhyGQoCAgICAgICAD4OEIgQ3AxAgAyAENwMAIAMgBTcDCCADIAIQhICAgAAhASADQSBqJICAgIAAIAELIgEBf0EAIQECQCAAQQNLDQAgAEECdCgC8KCAgwAhAQsgAQspAQF8ROqMoDlZPinGIQECQCAAQQNLDQAgAEEDdCsDgKGAgwAhAQsgAQsLAEEAKALkoICDAAsLAEEAKALooICDAAsLAEEAKALQgMCAAAuEBAMEfwF8AX8jgICAgABBIGshAgJAIABB8OHDh39xDQAgASAAQQR2QfABcSAAQQ9xciAAQQh2QYAecXIgAEEMdkGA4ANxciIAQQN0KwPggPCAADkDACAAQQJ0KALggOCAAA8LAkACQCAAQf8BcSIDDQBBACEEIAJBEGohAwwBCyACIAM2AhAgAkEQakEEciEDQQEhBAsCQCAAQQh2Qf8BcSIFRQ0AIAMgBTYCACAEQQFqIQQLAkAgAEEQdkH/AXEiA0UNACACQRBqIARBAnRyIAM2AgAgBEEBaiEECwJAAkAgAEEYdiIARQ0AIAJBEGogBEECdGogADYCACACQgA3AwggAkIANwMAIARBAWohBAwBCyACQgA3AwggAkIANwMAIAQNACABRAAAAAAAAAAAOQMAQQAPC0QAAAAAAAAAACEGQQAhACACIQMDQCACQRBqIABBAnRqKAIAIQUCQAJAIABBAWoiByAETg0AIAUgAkEQaiAHQQJ0aigCAEcNACADIAVB/gEgBUH+AUgbQQFqIgc2AgAgBkIBIAethrqgIAYgBUE0SBshBiAAQQJqIQAMAQsgAyAFNgIAIAchAAsgA0EEaiEDIAAgBEgNAAsgAigCCCEAIAIoAgQhAyACKAIAIQUgAigCDCEHIAEgBjkDACAFIANBCHRyIABBEHRyIAdBGHRyC7IEAwR/AXwBfyOAgICAAEEgayECAkAgAEHw4cOHf3ENACABIABBBHZB8AFxIABBD3FyIABBCHZBgB5xciAAQQx2QYDgA3FyIgBBA3QrA+CAoIEAOQMAIABBAnQoAuCAkIEADwsCQAJAIABB/4H8B3FBCHggAEEYeEH/gfwHcXIiAEH/AXEiAw0AQQAhBCACQRBqIQMMAQsgAiADNgIQIAJBEGpBBHIhA0EBIQQLAkAgAEEIdkH/AXEiBUUNACADIAU2AgAgBEEBaiEECwJAIABBEHZB/wFxIgNFDQAgAkEQaiAEQQJ0ciADNgIAIARBAWohBAsCQAJAIABBGHYiAEUNACACQRBqIARBAnRqIAA2AgAgAkIANwMIIAJCADcDACAEQQFqIQQMAQsgAkIANwMIIAJCADcDACAEDQAgAUQAAAAAAAAAADkDAEEADwtEAAAAAAAAAAAhBkEAIQAgAiEDA0AgAkEQaiAAQQJ0aigCACEFAkACQCAAQQFqIgcgBE4NACAFIAJBEGogB0ECdGooAgBHDQAgAyAFQf4BIAVB/gFIG0EBaiIHNgIAIAZCASAHrYa6oCAGIAVBNEgbIQYgAEECaiEADAELIAMgBTYCACAHIQALIANBBGohAyAAIARIDQALIAIoAgghACACKAIEIQMgAigCACEFIAIoAgwhByABIAY5AwAgBSADQQh0ciAAQRB0ciAHQRh0ciIAQf+B/AdxQQh4IABBGHhB/4H8B3FyC8UXFQF/AX4EfwF8BX4BfwF+AX8BfgF/An4BfwV+AX8BfgF/AX4BfwF+Bn8BfCOAgICAAEHgAWsiAySAgICAAAJAAkAgACkDACIEpyIFQRh2IgZFDQAgBUEQdkH/AXEiB0UNACAFQf8BcSIIRQ0AIAVBCHZB/wFxIgVFDQAgByAGRg0AIAggBUYNACAFIAdGDQAgBEI4iKciB0UNACAEQjCIp0H/AXEiBUUNACAEQiCIp0H/AXEiCEUNACAEQiiIp0H/AXEiBkUNACAFIAdGDQAgCCAGRg0AIAYgBUYNACAAKQMIIgSnIgVBGHYiBkUNACAFQRB2Qf8BcSIHRQ0AIAVB/wFxIghFDQAgBUEIdkH/AXEiBUUNACAHIAZGDQAgCCAFRg0AIAUgB0YNACAEQjiIpyIHRQ0AIARCMIinQf8BcSIFRQ0AIARCIIinQf8BcSIIRQ0AIARCKIinQf8BcSIGRQ0AIAUgB0YNACAIIAZGDQAgBiAFRg0AIAMgACkDADcDuAEgAyAAKQMINwPAASADQdABaiADQbgBahCUgICAACADKQPQASIEpxCVgICAAA0AIARCIIinEJWAgIAADQAgAykD2AEiBKcQlYCAgAANACAEQiCIpxCVgICAAA0AQQBBACgC5KCAgwBBAWo2AuSggIMAIAMgACkDADcDqAEgAyAAKQMINwOwASADQagBahCFgICAAEQAAAAAhNenwaAhCQwBCwJAIAFBAEoNAEEAQQAoAuSggIMAQQFqNgLkoICDACADIAApAwA3AwggAyAAKQMINwMQIANBCGoQhYCAgAAhCQwBCwJAAkAgACkDACIEpyIGQf8BcSIFQR9LDQAgBUEDdCkD4IDAgQAhCgwBC0EAKQPYgsCBACAEQv8Bg0KV+Kn6l7fem55/foUhCgsCQAJAIARCCIgiC6dB/wFxIgdBIEkNAEEAKQPYhMCBACALQv8Bg0KV+Kn6l7fem55/foUhDAwBCyAHQQN0KQPggsCBACEMCwJAAkAgBEIQiCILp0H/AXEiB0EgSQ0AQQApA9iGwIEAIAtC/wGDQpX4qfqXt96bnn9+hSENDAELIAdBA3QpA+CEwIEAIQ0LAkACQCAEQhiIIgunQf8BcSIHQSBJDQBBACkD2IjAgQAgC0L/AYNClfip+pe33puef36FIQ4MAQsgB0EDdCkD4IbAgQAhDgsCQAJAIARCIIgiC6dB/wFxIg9BIEkNAEEAKQPYisCBACALQv8Bg0KV+Kn6l7fem55/foUhEAwBCyAPQQN0KQPgiMCBACEQCwJAAkAgBEIoiCILp0H/AXEiEUEgSQ0AQQApA9iMwIEAIAtC/wGDQpX4qfqXt96bnn9+hSESDAELIBFBA3QpA+CKwIEAIRILAkACQCAEQjCIIgunQf8BcSITQSBJDQBBACkD2I7AgQAgC0L/AYNClfip+pe33puef36FIRQMAQsgE0EDdCkD4IzAgQAhFAsgBEI4iCELAkACQCAEQoCAgICAgICAIFQNAEEAKQPYkMCBACALQpX4qfqXt96bnn9+hSEVDAELIAunQQN0KQPgjsCBACEVCwJAAkAgACkDCCIEpyIIQf8BcSIWQR9LDQAgFkEDdCkD4JDAgQAhFwwBC0EAKQPYksCBACAEQv8Bg0KV+Kn6l7fem55/foUhFwsCQAJAIARCCIgiGKdB/wFxIgdBIEkNAEEAKQPYlMCBACAYQv8Bg0KV+Kn6l7fem55/foUhGQwBCyAHQQN0KQPgksCBACEZCwJAAkAgBEIQiCIYp0H/AXEiB0EgSQ0AQQApA9iWwIEAIBhC/wGDQpX4qfqXt96bnn9+hSEaDAELIAdBA3QpA+CUwIEAIRoLAkACQCAEQhiIIhinQf8BcSIHQSBJDQBBACkD2JjAgQAgGEL/AYNClfip+pe33puef36FIRsMAQsgB0EDdCkD4JbAgQAhGwsCQAJAIARCIIgiGKdB/wFxIhxBIEkNAEEAKQPYmsCBACAYQv8Bg0KV+Kn6l7fem55/foUhHQwBCyAcQQN0KQPgmMCBACEdCwJAAkAgBEIoiCIYp0H/AXEiHkEgSQ0AQQApA9icwIEAIBhC/wGDQpX4qfqXt96bnn9+hSEfDAELIB5BA3QpA+CawIEAIR8LAkACQCAEQjCIIhinQf8BcSIgQSBJDQBBACkD2J7AgQAgGEL/AYNClfip+pe33puef36FISEMAQsgIEEDdCkD4JzAgQAhIQsgBEI4iCEYAkACQCAEQoCAgICAgICAIFQNAEEAKQPYoMCBACAYQpX4qfqXt96bnn9+hSEEDAELIBinQQN0KQPgnsCBACEECyAMIAqFIA2FIA6FIBCFIBKFIBSFIBWFIBeFIBmFIBqFIBuFIB2FIB+FICGFIASFIgSnQf//B3FBGGwiIkHgoMCBAGohBwJAICIpA+CgwIEAIARSDQAgASAHLAAUSg0AIAJE6Qsh5/3/7z+iIAcqAhC7ZUUNAEEAQQAoAuiggIMAQQFqNgLooICDACAHKwMIIQkMAQsgAyAAKQMANwOYASADIAApAwg3A6ABIBinIiIgC6ciIyAgIBMgHiARIBwgDyAIQRh2IiQgBkEYdiIlIAhBEHZB/wFxIiYgBkEQdkH/AXEiJyAIQQh2Qf8BcSIIIAZBCHZB/wFxIgYgFiAFIBYgBUsbIhYgBiAWSxsiBiAIIAZLGyIGICcgBksbIgYgJiAGSxsiBiAlIAZLGyIGICQgBksbIgYgDyAGSxsiBiAcIAZLGyIGIBEgBksbIgYgHiAGSxsiBiATIAZLGyIGICAgBksbIgYgIyAGSxsiBiAiIAZLGyEPIAFBf2ohBkEAIQgCQAJAIANBmAFqQQAgA0HQAWogA0HIAWoQhoCAgAANAETqjKA5WT4pxiEJDAELAkACQCAFQQZJDQAgAy0A0AEgBU8NAEQAAAAgX6ACwiEJIAUgD0YNAQtEAAAAAAAAAAAhCQsgAyADKQPYATcDkAEgAyADKQPQATcDiAEgCSADQYgBaiAGIAIQh4CAgACgIglE6oygOVk+KcYgCUTqjKA5WT4pxmQbIQlBASEICyADIAApAwA3A3ggAyAAKQMINwOAAQJAIANB+ABqQQMgA0HQAWogA0HIAWoQhoCAgABFDQACQAJAIAVBBkkNACADLQDQASAFTw0ARAAAACBfoALCISggBSAPRg0BC0QAAAAAAAAAACEoCyADIAMpA9gBNwNwIAMgAykD0AE3A2ggKCADQegAaiAGIAIQh4CAgACgIiggCSAoIAlkGyEJQQEhCAsgAyAAKQMANwNYIAMgACkDCDcDYAJAIANB2ABqQQEgA0HQAWogA0HIAWoQhoCAgABFDQACQAJAIAVBBkkNACADLQDQASAFTw0ARAAAACBfoALCISggBSAPRg0BC0QAAAAAAAAAACEoCyADIAMpA9gBNwNQIAMgAykD0AE3A0ggKCADQcgAaiAGIAIQh4CAgACgIiggCSAoIAlkGyEJQQEhCAsgAyAAKQMANwM4IAMgACkDCDcDQAJAAkAgA0E4akECIANB0AFqIANByAFqEIaAgIAARQ0AAkACQCAFQQZJDQAgAy0A0AEgBU8NAEQAAAAgX6ACwiEoIAUgD0YNAQtEAAAAAAAAAAAhKAsgAyADKQPYATcDMCADIAMpA9ABNwMoICggA0EoaiAGIAIQh4CAgACgIiggCSAoIAlkGyEJDAELIAgNACADIAApAwg3AyAgAyAAKQMANwMYIANBGGoQhYCAgABEAAAAAITXp8GgIQkLAkAgBykDACAEUg0AAkAgASAHLAAUIgBKDQAgASAARw0CIAIgByoCELtkRQ0CCyAHIAk5AwggByABOgAUIAcgArY4AhAgB0EALQDgoICDADoAFQwBCwJAIActABVBAC0A4KCAgwAiAEcNACABIAcsABRIDQELIAcgAToAFCAHIAQ3AwAgByAAOgAVIAcgCTkDCCAHIAK2OAIQCyADQeABaiSAgICAACAJC84BAQJ+IAAgASkDACICQhiIQoD+A4MgAkL/AYOEIAEpAwgiA0IQhkKAgPwHg4QgA0IIiEKAgID4D4OEIAJCCIhC/wGDIAJCIIhCgP4Dg4QgA0IIhkKAgPwHg4QgA0IQiEKAgID4D4OEQiCGhDcDACAAIAJCEIhC/wGDIAJCKIhCgP4Dg4QgA0KAgPwHg4QgA0IYiEKAgID4D4OEIAJCMIinQYD+A3EgAqdBGHZyIAOnQQh2QYCA/AdxciADQiCIp0GAgIB4cXKtQiCGhDcDCAtRAQR/QQEhAQJAIABBGHYiAkUNACAAQRB2Qf8BcSIDRQ0AIABB/wFxIgRFDQAgAEEIdkH/AXEiAEUNACADIAJGIAQgAEYgACADRnJyIQELIAELC2UCAEGAgMAAC1AAAAAAAQAAAAIAAAADAAAAAAAAAAMAAAACAAAAAQAAAAIAAAABAAAAAAAAAAMAAAACAAAAAwAAAAAAAAABAAAAAAAAAAMAAAABAAAAAgAAAABB0IDAAAsE/////w==";

const WASM_BINARY_PATH = 'wasm/engine.baa41f2a.wasm';

let wasm_exports = null;
let wasm_ready = false;
let wasm_init_promise = null;

async function init_wasm() {
  if (wasm_ready) return true;
  if (wasm_init_promise) return wasm_init_promise;

  wasm_init_promise = (async () => {
    try {
      let bytes = null;
      try {
        const wasmUrl = (typeof importScripts === 'function') ? '../' + WASM_BINARY_PATH : WASM_BINARY_PATH;
        const response = await fetch(wasmUrl);
        if (response.ok) {
          bytes = await response.arrayBuffer();
        }
      } catch (_) {}

      if (!bytes && typeof EMBEDDED_WASM_B64 === 'string' && EMBEDDED_WASM_B64.length > 0) {
        const bin_str = atob(EMBEDDED_WASM_B64);
        const len = bin_str.length;
        const u8 = new Uint8Array(len);
        for (let i = 0; i < len; i++) {
          u8[i] = bin_str.charCodeAt(i);
        }
        bytes = u8.buffer;
      }

      if (!bytes) {
        throw new Error('wasm binary not available');
      }

      const { instance } = await WebAssembly.instantiate(bytes, {});
      wasm_exports = instance.exports;
      if (wasm_exports.wasm_init) {
        wasm_exports.wasm_init();
      }
      wasm_ready = true;
      return true;
    } catch (err) {
      console.warn('wasm search engine unavailable, using javascript fallback:', err);
      wasm_ready = false;
      return false;
    }
  })();

  return wasm_init_promise;
}

if (typeof window !== 'undefined' && typeof importScripts !== 'function') {
  init_wasm();
}

function get_search_depth_wasm(board) {
  const empty = get_empty_cells(board).length;
  return empty <= 4 ? 6 : 5;
}

function rank_tile_score(r) {
  return r === 0 ? 0 : (r * Math.pow(2, r));
}

function eval_line_exps(c0, c1, c2, c3) {
  const a0 = rank_tile_score(c0);
  const a1 = rank_tile_score(c1);
  const a2 = rank_tile_score(c2);
  const a3 = rank_tile_score(c3);

  // descending (left to right)
  let score_desc = a0;
  score_desc += (a0 >= a1) ? (a0 + a1) : ((a0 - a1) * 12);
  if (a0 === a1 && a0 > 0) score_desc += a0;
  score_desc += (a1 >= a2) ? (a1 + a2) : ((a1 - a2) * 12);
  if (a1 === a2 && a1 > 0) score_desc += a1;
  score_desc += (a2 >= a3) ? (a2 + a3) : ((a2 - a3) * 12);
  if (a2 === a3 && a2 > 0) score_desc += a2;
  return score_desc;
}

const SCORE_MAP_DESC = new Float64Array(65536);

for (let i = 0; i < 65536; i++) {
  SCORE_MAP_DESC[i] = eval_line_exps(i & 0xF, (i >> 4) & 0xF, (i >> 8) & 0xF, (i >> 12) & 0xF);
}

function cell_exp(v) {
  return v > 0 ? Math.round(Math.log2(v)) : 0;
}

function eval_line_fast(e0, e1, e2, e3) {
  const mask = e0 | e1 | e2 | e3;
  if (mask >= 0 && mask < 16) {
    return SCORE_MAP_DESC[e0 | (e1 << 4) | (e2 << 8) | (e3 << 12)];
  }
  return eval_line_exps(e0, e1, e2, e3);
}

function evaluate_board(board) {
  let total_score = 0;
  for (let r = 0; r < 4; r++) {
    total_score += eval_line_fast(
      cell_exp(board[r][0]),
      cell_exp(board[r][1]),
      cell_exp(board[r][2]),
      cell_exp(board[r][3])
    );
  }

  for (let c = 0; c < 4; c++) {
    total_score += eval_line_fast(
      cell_exp(board[0][c]),
      cell_exp(board[1][c]),
      cell_exp(board[2][c]),
      cell_exp(board[3][c])
    );
  }

  return total_score;
}

function get_search_depth(board) {
  const empty = get_empty_cells(board).length;
  return empty <= 4 ? 4 : 3;
}

const ANCHOR_PENALTY = 1e10;
const GAME_OVER_PENALTY = 2e8;

function board_max_exp(board) {
  let max_e = 0;
  for (let r = 0; r < 4; r++) {
    for (let c = 0; c < 4; c++) {
      const e = cell_exp(board[r][c]);
      if (e > max_e) max_e = e;
    }
  }
  return max_e;
}

function is_search_anchor_violation(old_board, new_board) {
  const old_corner = cell_exp(old_board[0][0]);
  const new_corner = cell_exp(new_board[0][0]);
  return old_corner >= 6 && new_corner < old_corner && old_corner === board_max_exp(old_board);
}

function expectimax_max(board, depth, prob) {
  if (is_game_over(board)) {
    nodes_evaluated++;
    return evaluate_board(board) - GAME_OVER_PENALTY;
  }
  if (depth <= 0) {
    nodes_evaluated++;
    return evaluate_board(board);
  }

  const hash = compute_zobrist_hash(board);
  const tt_idx = Number(hash & TT_MASK);

  if (tt_keys[tt_idx] === hash && tt_depths[tt_idx] >= depth && tt_probs[tt_idx] >= prob * (1.0 - 1e-6)) {
    tt_hits_count++;
    return tt_values[tt_idx];
  }

  let best = -Infinity;
  let has_valid_move = false;

  const search_dirs = [0, 3, 1, 2];
  for (let i = 0; i < 4; i++) {
    const dir = search_dirs[i];
    const res = move(board, dir);
    if (!res.moved) continue;
    has_valid_move = true;

    const penalty = is_search_anchor_violation(board, res.board) ? -ANCHOR_PENALTY : 0;
    const val = penalty + expectimax_chance(res.board, depth - 1, prob);
    if (val > best) best = val;
  }

  const final_val = has_valid_move ? best : (evaluate_board(board) - GAME_OVER_PENALTY);

  if (tt_keys[tt_idx] === hash) {
    if (depth > tt_depths[tt_idx] || (depth === tt_depths[tt_idx] && prob > tt_probs[tt_idx])) {
      tt_depths[tt_idx] = depth;
      tt_values[tt_idx] = final_val;
      tt_probs[tt_idx] = prob;
      tt_age[tt_idx] = current_search_age;
    }
  } else if (tt_age[tt_idx] !== current_search_age || depth >= tt_depths[tt_idx]) {
    tt_keys[tt_idx] = hash;
    tt_depths[tt_idx] = depth;
    tt_values[tt_idx] = final_val;
    tt_probs[tt_idx] = prob;
    tt_age[tt_idx] = current_search_age;
  }

  return final_val;
}

function expectimax_chance(board, depth, prob) {
  const empty = get_empty_cells(board);
  if (empty.length === 0) {
    nodes_evaluated++;
    return evaluate_board(board);
  }

  let avg = 0.0;
  let weight_sum = 0.0;
  const cell_prob = prob / empty.length;

  for (let i = 0; i < empty.length; i++) {
    const [r, c] = empty[i];
    for (let t = 0; t < 2; t++) {
      const val = t === 0 ? 2 : 4;
      const tile_prob = t === 0 ? 0.9 : 0.1;
      const branch_prob = cell_prob * tile_prob;
      if (branch_prob < PROB_THRESHOLD) continue;

      const b = clone(board);
      b[r][c] = val;
      const child_val = expectimax_max(b, depth, branch_prob);
      avg += tile_prob * child_val;
      weight_sum += tile_prob;
    }
  }

  if (weight_sum > 0) return avg / weight_sum;
  nodes_evaluated++;
  return evaluate_board(board);
}

const CORNER_DIR_MAP = [
  [0, 1, 2, 3],
  [0, 3, 2, 1],
  [2, 1, 0, 3],
  [2, 3, 0, 1]
];

function orient_board(board, corner) {
  if (corner === 0) return board;
  const out = new Array(4);
  for (let r = 0; r < 4; r++) {
    const sr = (corner >= 2) ? (3 - r) : r;
    const src_row = board[sr];
    if (corner === 1 || corner === 3) {
      out[r] = [src_row[3], src_row[2], src_row[1], src_row[0]];
    } else {
      out[r] = [src_row[0], src_row[1], src_row[2], src_row[3]];
    }
  }
  return out;
}

function choose_anchor_corner(board) {
  const corners = [
    cell_exp(board[0][0]),
    cell_exp(board[0][3]),
    cell_exp(board[3][0]),
    cell_exp(board[3][3])
  ];
  let max_c = corners[0];
  for (let i = 1; i < 4; i++) {
    if (corners[i] > max_c) max_c = corners[i];
  }
  const max_board = board_max_exp(board);
  if (max_board < 6) return 0;

  const target_c = (max_c === max_board) ? max_c : -1;
  let best_corner = 0;
  let best_eval = -Infinity;
  for (let c = 0; c < 4; c++) {
    if (target_c === -1 || corners[c] === target_c) {
      const ev = evaluate_board(orient_board(board, c));
      if (ev > best_eval) {
        best_eval = ev;
        best_corner = c;
      }
    }
  }
  return best_corner;
}

function ai_best_move(board) {
  const t0 = (typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now();
  nodes_evaluated = 0;
  tt_hits_count = 0;
  current_search_age = (current_search_age + 1) & 0xFF;

  // 1. wasm expectimax search (depth 5-6)
  if (wasm_ready && wasm_exports && wasm_exports.wasm_get_board_ptr && wasm_exports.wasm_search_buf && wasm_exports.memory) {
    const search_depth = get_search_depth_wasm(board);
    last_search_depth = search_depth;

    const ptr = wasm_exports.wasm_get_board_ptr();
    const buf = new Uint8Array(wasm_exports.memory.buffer, ptr, 16);
    for (let r = 0; r < 4; r++) {
      for (let c = 0; c < 4; c++) {
        buf[r * 4 + c] = cell_exp(board[r][c]);
      }
    }

    const best_dir = wasm_exports.wasm_search_buf(search_depth);

    nodes_evaluated = wasm_exports.wasm_get_nodes ? wasm_exports.wasm_get_nodes() : 0;
    tt_hits_count = wasm_exports.wasm_get_tt_hits ? wasm_exports.wasm_get_tt_hits() : 0;

    const dir_values = [null, null, null, null];
    for (let d = 0; d < 4; d++) {
      const valid = wasm_exports.wasm_is_dir_valid
        ? wasm_exports.wasm_is_dir_valid(d) !== 0
        : (wasm_exports.wasm_get_dir_val ? wasm_exports.wasm_get_dir_val(d) > -1e15 : false);
      dir_values[d] = (valid && wasm_exports.wasm_get_dir_val) ? wasm_exports.wasm_get_dir_val(d) : null;
    }

    last_directional_telemetry = {
      up: dir_values[0],
      right: dir_values[1],
      down: dir_values[2],
      left: dir_values[3],
      best_dir: best_dir,
      raw: dir_values,
      source: 'wasm-expectimax'
    };

    const t1 = (typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now();
    last_move_time_ms = t1 - t0;
    return best_dir;
  }

  // fallback to javascript expectimax search
  const search_depth = get_search_depth(board);
  last_search_depth = search_depth;

  const corner = choose_anchor_corner(board);
  const canon_board = orient_board(board, corner);
  const dir_map = CORNER_DIR_MAP[corner];

  let best_dir = -1;
  let best_val = -Infinity;
  const dir_values = [null, null, null, null];

  const search_dirs = [0, 3, 1, 2];
  for (let i = 0; i < 4; i++) {
    const canon_dir = search_dirs[i];
    const orig_dir = dir_map[canon_dir];
    const result = move(canon_board, canon_dir);
    if (!result.moved) {
      dir_values[orig_dir] = null;
      continue;
    }

    const is_violation = is_search_anchor_violation(canon_board, result.board);
    const penalty = is_violation ? -ANCHOR_PENALTY : 0;

    const val = penalty + expectimax_chance(result.board, search_depth - 1, 1.0);
    dir_values[orig_dir] = val;

    if (val > best_val) {
      best_val = val;
      best_dir = orig_dir;
    }
  }

  last_directional_telemetry = {
    up: dir_values[0],
    right: dir_values[1],
    down: dir_values[2],
    left: dir_values[3],
    best_dir: best_dir,
    raw: dir_values,
    source: 'expectimax'
  };

  const t1 = (typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now();
  last_move_time_ms = t1 - t0;
  return best_dir;
}

function get_directional_values() {
  return last_directional_telemetry;
}

function get_last_search_stats() {
  return {
    depth: last_search_depth,
    time_ms: last_move_time_ms,
    nodes: nodes_evaluated,
    tt_hits: tt_hits_count,
    directional: last_directional_telemetry,
    source: last_directional_telemetry.source || 'expectimax'
  };
}

let ai_worker = null;
let ai_worker_failed = false;
let worker_req_seq = 0;
const worker_pending = new Map();

function reset_worker(err) {
  if (ai_worker) {
    try { ai_worker.terminate(); } catch (_) {}
    ai_worker = null;
  }
  const pending = Array.from(worker_pending.values());
  worker_pending.clear();
  for (const p of pending) {
    p.reject(err || new Error('worker failed'));
  }
}

function ensure_worker(worker_path) {
  if (ai_worker || ai_worker_failed || typeof Worker !== 'function' || !worker_path) return ai_worker;
  if (typeof window !== 'undefined' && window.location && window.location.protocol === 'file:') return null;
  try {
    const w = new Worker(worker_path);
    w.onmessage = (e) => {
      const msg = e && e.data;
      if (!msg || !worker_pending.has(msg.id)) return;
      const entry = worker_pending.get(msg.id);
      worker_pending.delete(msg.id);
      if (msg.error) {
        entry.reject(new Error(msg.error));
        return;
      }
      if (msg.stats) {
        last_search_depth = msg.stats.depth;
        last_move_time_ms = msg.stats.time_ms;
        nodes_evaluated = msg.stats.nodes;
        tt_hits_count = msg.stats.tt_hits;
        if (msg.stats.directional) {
          last_directional_telemetry = msg.stats.directional;
        }
      }
      entry.resolve({ dir: msg.best_dir, stats: msg.stats || get_last_search_stats() });
    };
    w.onerror = () => {
      ai_worker_failed = true;
      reset_worker(new Error('worker runtime error'));
    };
    ai_worker = w;
    return ai_worker;
  } catch (_) {
    ai_worker_failed = true;
    return null;
  }
}

async function best_move_async(board, worker_path) {
  const w = ensure_worker(worker_path);
  if (w) {
    try {
      return await new Promise((resolve, reject) => {
        const id = ++worker_req_seq;
        worker_pending.set(id, { resolve, reject });
        w.postMessage({ id, board });
      });
    } catch (_) {
      ai_worker_failed = true;
      reset_worker();
    }
  }
  await init_wasm();
  const dir = ai_best_move(board);
  return { dir, stats: get_last_search_stats() };
}

if (typeof window !== 'undefined') {
  window.ai_best_move = ai_best_move;
  window.get_directional_values = get_directional_values;
  window.get_last_search_stats = get_last_search_stats;
  window.init_wasm = init_wasm;
  window.AI = {
    best_move: ai_best_move,
    best_move_async,
    get_stats: get_last_search_stats,
    is_wasm_ready: () => wasm_ready,
    init_wasm
  };
}