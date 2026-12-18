import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { Building2 } from 'lucide-react';
import { DEPARTMENTS } from './Sidebar';

type Department = { id: string; name: string };
const Directory = createContext<{
  departments: typeof DEPARTMENTS;
  update: (rows: Department[]) => void;
} | null>(null);

export function useDirectory() {
  const value = useContext(Directory);
  if (!value) throw new Error('Department directory unavailable');
  return value;
}

export function DepartmentDirectory({children, logout}: {children: ReactNode; logout: () => void}) {
  const [rows, update] = useState<Department[]>();
  const [error,setError] = useState('');
  useEffect(()=>{
    let active=true;
    invoke<Department[]>('list_departments').then(list=>{if(active) update(list);})
      .catch(e=>{if(active) setError(String(e));});
    return ()=>{active=false;};
  },[]);
  if (error) return <div role="alert" className="p-8">{error} <button onClick={logout}>Sign out</button></div>;
  if (!rows) return <p role="status" className="p-8">Loading departments…</p>;
  const departments=rows.map(({id,name})=>{
    const builtIn=DEPARTMENTS.find(d=>d.id===id);
    return builtIn ? {...builtIn,name} : {id,name,shortName:name,description:'No configured monitoring feed',icon:Building2};
  });
  return <Directory.Provider value={{departments,update}}>{children}</Directory.Provider>;
}
