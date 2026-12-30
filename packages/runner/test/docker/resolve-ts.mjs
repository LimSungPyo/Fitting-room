// 소스는 확장자 없이 import하므로 Node만으로 실행하는 child.ts에서 .ts를 찾아 준다
import { registerHooks } from "node:module";

registerHooks({
  resolve: (specifier, context, next) =>
    next(/^\.{1,2}\//.test(specifier) && !/\.\w+$/.test(specifier) ? `${specifier}.ts` : specifier, context),
});
