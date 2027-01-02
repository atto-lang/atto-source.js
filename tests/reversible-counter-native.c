// Oracle for the LLVM transition only. The host mailbox is tested in JS.
#include <stdint.h>
#include <stdio.h>
#include <inttypes.h>
#include <assert.h>
void forward(void *);
void inverse(void *);
static uint64_t amount(uint64_t i) {
    uint64_t x=i*UINT64_C(0x9e3779b97f4a7c15);
    return (x<<17)|(x>>47);
}
int main(void) {
    uint64_t r[2]={1,0}, expected=1;
    for(uint64_t i=1;i<=1000000;i++) {
        r[1]=amount(i);
        expected=(expected+r[1])^r[1];
        forward(r);
        assert(r[0]==expected && r[1]==amount(i));
    }
    uint64_t mid=r[0];
    assert(mid==UINT64_C(769974851575993129));
    for(uint64_t i=1000000;i;i--) {
        r[1]=amount(i);
        expected=(expected^r[1])-r[1];
        inverse(r);
        assert(r[0]==expected && r[1]==amount(i));
    }
    assert(r[0]==1);
    printf("LLVM midpoint=%"PRIu64" restored=%"PRIu64"\n",mid,r[0]);
}
