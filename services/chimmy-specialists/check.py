from worker import extract, rerank, write

assert rerank('What day do waivers clear?', ['Draft order is random.', 'Waivers clear on Wednesday.'])['indices'][0] == 1
print('BGE check passed', flush=True)
assert extract('The Kansas City Chiefs drafted Patrick Mahomes in 2017.')['entities']
print('GLiNER check passed', flush=True)
assert write('Write a short reminder to set fantasy lineups.')['text']
print('Qwen 4B check passed', flush=True)
