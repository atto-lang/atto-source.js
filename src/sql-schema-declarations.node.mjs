// Restricted schema prefix, matching the Java logical-schema declaration profile.
const grammar=new Set('define schema as table pub val end'.split(' '));
const sql=new Set('select from where and or not is null like in order by asc desc limit insert into values update set delete join inner on as true false left right full outer cross natural using'.split(' '));
const types=new Map([['int','INT'],['String','TEXT'],['bool','BOOL'],['float','FLOAT']]);
const space=c=>c===' '||c==='\t'||c==='\r'||c==='\n';
const part=c=>c!==undefined&&/[A-Za-z0-9_]/.test(c);
export function parseSqlSchemaDeclarations(text){
  if(typeof text!=='string'||text.length>65536)throw new TypeError('source budget');
  let at=0;
  const fail=reason=>{throw new TypeError('schema prefix at '+at+': '+reason);};
  const skip=()=>{while(space(text[at]))at++;};
  const take=value=>{skip();if(!text.startsWith(value,at)||part(text[at+value.length]))return false;at+=value.length;return true;};
  const expect=value=>{if(!take(value))fail('expected '+value);};
  const word=()=>{skip();const m=/[A-Za-z_][A-Za-z0-9_]*/y;m.lastIndex=at;const result=m.exec(text);if(!result)fail('word');at=m.lastIndex;return result[0];};
  const ident=sqlName=>{const s=word();if(!/^[a-z_][a-z0-9_]{0,127}$/.test(s)||grammar.has(s)||(sqlName&&sql.has(s)))fail('identifier');return s;};
  const punct=c=>{skip();if(text[at]!==c)return false;at++;return true;};
  const schemas=new Map();
  while(take('define')){
    expect('schema');const name=ident(false);expect('as');
    const tables=[],tableNames=new Set();
    while(take('define')){
      expect('table');const table=ident(true);expect('as');
      if(tableNames.has(table)||tables.length>=128)fail('table budget or duplicate');tableNames.add(table);
      const columns=[],columnNames=new Set();
      while(!take('end')){
        expect('pub');expect('val');const type=types.get(word());if(!type)fail('column type');
        const nullable=punct('?'),column=ident(true);if(!punct(';'))fail('semicolon');
        if(columnNames.has(column)||columns.length>=256)fail('column budget or duplicate');columnNames.add(column);
        columns.push({name:column,type,nullable,hasDefault:false});
      }
      if(!columns.length)fail('empty table');tables.push({name:table,columns});
    }
    expect('end');if(!tables.length||schemas.size>=128||schemas.has(name))fail('schema budget or duplicate');schemas.set(name,tables);
  }
  if(!schemas.size)fail('expected schema declaration');
  return {schemas,next:at};
}
