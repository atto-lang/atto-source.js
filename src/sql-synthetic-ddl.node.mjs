// Inert synthetic DDL for already resolved portable logical schemas.
const kinds={INT:['INTEGER','BIGINT'],TEXT:['TEXT','TEXT'],BOOL:['BOOLEAN','BOOLEAN'],FLOAT:['REAL','DOUBLE PRECISION']};
const reserved=new Set('SELECT FROM WHERE AND OR NOT IS NULL LIKE IN ORDER BY ASC DESC LIMIT INSERT INTO VALUES UPDATE SET DELETE JOIN INNER ON AS TRUE FALSE LEFT RIGHT FULL OUTER CROSS NATURAL USING'.split(' '));
export function renderSyntheticSqlDdl(tables,dialect) {
  if(dialect!=='sqlite'&&dialect!=='postgres')throw new TypeError('dialect');
  const pg=dialect==='postgres';
  const ident=name=>{
    if(typeof name!=='string'||!/^[a-z_][a-z0-9_]{0,127}(?![\s\S])/.test(name)||reserved.has(name.toUpperCase())||(pg&&name.length>63))throw new TypeError('identifier');
    return '"'+name+'"';
  };
  if(!Array.isArray(tables)||tables.length===0||tables.length>128)throw new TypeError('schema budget');
  const names=new Set(),rows=[];
  for(const table of tables) {
    if(!table)throw new TypeError('table');
    const name=table.name,quoted=ident(name),columns=table.columns;
    if(names.has(name)||(!pg&&name.startsWith('sqlite_'))||!Array.isArray(columns)||!columns.length||columns.length>256)throw new TypeError('table');
    names.add(name);
    const cols=new Set(),fields=[];
    for(const c of columns) {
      if(!c||typeof c.nullable!=='boolean'||c.hasDefault!==false||!Object.hasOwn(kinds,c.type))throw new TypeError('column');
      const id=ident(c.name);
      if(cols.has(c.name))throw new TypeError('duplicate column');cols.add(c.name);
      fields.push(id+' '+kinds[c.type][Number(pg)]+(c.nullable?'':' NOT NULL'));
    }
    rows.push([name,'CREATE TABLE '+quoted+' ('+fields.join(', ')+');\n']);
  }
  return rows.sort((a,b)=>a[0]<b[0]?-1:a[0]>b[0]?1:0).map(x=>x[1]).join('');
}
