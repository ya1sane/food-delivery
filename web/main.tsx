import { StrictMode, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import type { components } from './api';
import './style.css';

type S = components['schemas'];
let token = '';

async function api<T>(path: string, body?: unknown, headers: Record<string, string> = {}): Promise<T> {
  const res = await fetch('/api' + path, {
    method: body ? 'POST' : 'GET',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}`, ...headers },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json();
  if (!res.ok) throw new Error(errors[data.title] ?? 'Щось пішло не так. Спробуйте ще раз.');
  return data;
}
const errors: Record<string, string> = {
  'bad-credentials': 'Невірна пошта або пароль.', 'email-taken': 'Ця пошта вже зареєстрована.',
  validation: 'Перевірте введені дані.', 'order-not-free': 'Замовлення вже взяв інший кур’єр.',
};
const statuses = { new: 'Нове', cooking: 'Готується', ready: 'Готове', taken: 'У дорозі', delivered: 'Доставлене', cancelled: 'Скасоване' };
const actions = {
  customer: { new: ['cancelled', 'Скасувати'] }, restaurant: { new: ['cooking', 'Готувати'], cooking: ['ready', 'Готове'] },
  courier: { ready: ['claim', 'Взяти'], taken: ['delivered', 'Доставлено'] }, admin: {},
} as Record<string, Record<string, string[]>>;

function useList<T>(path: string, version: number) {
  const [data, setData] = useState<T[]>();
  const [error, setError] = useState('');
  useEffect(() => { setError(''); api<T[]>(path).then(setData, (e: Error) => setError(e.message)); }, [path, version]);
  return { data, error };
}
function State({ data, error, empty }: { data?: unknown[]; error: string; empty: string }) {
  if (error) return <p role="alert">{error}</p>;
  if (!data) return <p>Завантаження…</p>;
  return data.length ? null : <p>{empty}</p>;
}

function App() {
  const [role, setRole] = useState<S['Session']['role']>();
  const [error, setError] = useState('');
  async function enter(form: FormData, register: boolean) {
    const body = { email: form.get('email'), password: form.get('password') };
    try {
      setError('');
      if (register) await api('/register', body);
      const s = await api<S['Session']>('/login', body);
      token = s.token; setRole(s.role);
    } catch (e) { setError((e as Error).message); }
  }
  return <main>
    <h1>Доставка їжі</h1>
    {role ? <><button onClick={() => { token = ''; setRole(undefined); }}>Вийти</button><Orders role={role} /></> :
      <form onSubmit={e => { e.preventDefault(); const b = (e.nativeEvent as SubmitEvent).submitter as HTMLButtonElement; void enter(new FormData(e.currentTarget), b.value === 'register'); }}>
        <input name="email" type="email" aria-label="Пошта" placeholder="Пошта" required />
        <input name="password" type="password" aria-label="Пароль" placeholder="Пароль (від 8 символів)" minLength={8} required />
        <button>Увійти</button><button value="register">Зареєструватися</button>
        {error && <p role="alert">{error}</p>}
      </form>}
  </main>;
}

function Orders({ role }: { role: string }) {
  const [version, setVersion] = useState(0);
  const [page, setPage] = useState(1);
  const [message, setMessage] = useState('');
  const orders = useList<S['Order']>(`/orders?page=${page}`, version);
  async function run(task: Promise<unknown>) {
    try { await task; setMessage(''); } catch (e) { setMessage((e as Error).message); }
    setVersion(v => v + 1);
  }
  return <>
    {role === 'customer' && <Menu onOrder={run} />}
    <h2>Замовлення</h2>
    <button onClick={() => setVersion(v => v + 1)}>Оновити</button>
    {message && <p role="alert">{message}</p>}
    {role === 'restaurant' && <form onSubmit={e => { e.preventDefault(); const f = new FormData(e.currentTarget); void run(api('/dishes', { name: f.get('name'), priceCents: Math.round(Number(f.get('price')) * 100) })); e.currentTarget.reset(); }}>
      <input name="name" aria-label="Назва страви" placeholder="Назва страви" minLength={2} required />
      <input name="price" type="number" min="1" aria-label="Ціна, грн" placeholder="Ціна, грн" required />
      <button>Додати страву</button>
    </form>}
    {role === 'admin' && <Report />}
    <State {...orders} empty="Замовлень поки немає." />
    <ul>{orders.data?.map(o => { const a = actions[role][o.status]; return <li key={o.id}>
      <span>№{o.id}, {statuses[o.status]}</span>
      {a && <button onClick={() => run(api(`/orders/${o.id}/${a[0] === 'claim' ? 'claim' : 'status'}`, a[0] === 'claim' ? {} : { status: a[0] }))}>{a[1]}</button>}
    </li>; })}</ul>
    <button disabled={page === 1} onClick={() => setPage(page - 1)}>Назад</button>{' '}
    <button disabled={(orders.data?.length ?? 0) < 20} onClick={() => setPage(page + 1)}>Далі</button>
  </>;
}

function Report() {
  const report = useList<S['ReportRow']>('/report', 0);
  return <><h2>Звіт по ресторанах</h2><State {...report} empty="Ресторанів немає." />
    <ul>{report.data?.map(r => <li key={r.id}><span>{r.name}</span><span>замовлень: {r.orders}, виручка: {r.revenueCents / 100} грн</span></li>)}</ul></>;
}

function Menu({ onOrder }: { onOrder: (p: Promise<unknown>) => Promise<void> }) {
  const [max, setMax] = useState('');
  const dishes = useList<S['Dish']>(`/dishes${max ? `?maxPrice=${Number(max) * 100}` : ''}`, 0);
  const [cart, setCart] = useState<S['Dish'][]>([]);
  const [address, setAddress] = useState('');
  const [key, setKey] = useState(() => crypto.randomUUID());
  const count = (id: number) => cart.filter(d => d.id === id).length;
  const items = [...new Set(cart.map(d => d.id))].map(dishId => ({ dishId, quantity: count(dishId) }));
  return <>
    <h2>Меню</h2>
    <input type="number" min="1" aria-label="Ціна до, грн" placeholder="Ціна до, грн" value={max} onChange={e => setMax(e.target.value)} />
    <State {...dishes} empty="За цим фільтром страв немає." />
    <ul>{dishes.data?.map(d => <li key={d.id}>
      <span>{d.name}, {d.priceCents / 100} грн {count(d.id) > 0 && `(у кошику: ${count(d.id)})`}</span>
      <button disabled={cart.length > 0 && cart[0].restaurantId !== d.restaurantId} onClick={() => { setCart([...cart, d]); setKey(crypto.randomUUID()); }}>Додати</button>
    </li>)}</ul>
    {cart.length > 0 && <form onSubmit={e => { e.preventDefault(); void onOrder(api('/orders', { restaurantId: cart[0].restaurantId, address, items }, { 'Idempotency-Key': key }).then(() => { setCart([]); setKey(crypto.randomUUID()); })); }}>
      <input aria-label="Адреса доставки" placeholder="Адреса доставки" minLength={5} value={address} onChange={e => { setAddress(e.target.value); setKey(crypto.randomUUID()); }} required />
      <button>Замовити на {cart.reduce((s, d) => s + d.priceCents, 0) / 100} грн</button>
      <button type="button" onClick={() => setCart([])}>Очистити кошик</button>
    </form>}
  </>;
}
createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>);
